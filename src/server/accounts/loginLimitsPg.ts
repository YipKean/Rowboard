import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Postgres, Query } from "../postgres.mjs";
import { expiresAt, limitKeys, lockedSeconds, type Counter, type LoginLimits } from "./loginLimits";

// Longer than any counter in loginLimits.ts is remembered.
const FORGET_AFTER    = 24 * 60 * 60_000;
// Longer than checking a password can take, so the process of an attempt this old has ended.
const ABANDONED_AFTER = 5 * 60_000;
const NEVER           = new Date( 0 ).toISOString();

type Outcome = "failed" | "succeeded" | "cancelled";
/** One attempt's place in one counter, until the attempt is settled. */
type Place   = { id: string; key: string; kind: string };

const COUNTERS = `SELECT login_attempts.*,
		( SELECT count( * )::int FROM login_reservations WHERE attempt_id = login_attempts.id ) AS pending,
		( SELECT max( reserved_at ) FROM login_reservations WHERE attempt_id = login_attempts.id ) AS last_reserved_at
	FROM login_attempts WHERE key = ANY( $1 )`;

function _counter( row: Record<string, unknown> ): Counter {
	const time = new Date( ( row.last_reserved_at as Date | null ) ?? 0 ).getTime();
	return {
		kind: row.kind as Counter["kind"],
		startedAt: new Date( row.started_at as Date ).getTime(),
		failures: Number( row.failures ),
		lastFailedAt: new Date( row.last_failed_at as Date ).getTime(),
		// Only their number and the latest time matter to the limits.
		pending: new Set( Array.from( { length: Number( row.pending ) }, () => ( { time } ) ) ),
	};
}

// Hashed, so the table lists no usernames or addresses.
function _hashed( key: string ) {
	return createHash( "sha256" ).update( key ).digest( "hex" );
}

/**
 * The limits of loginLimits.ts, counted in PostgreSQL for hosts that answer requests from several
 * processes. An attempt holds a reservation in each of its counters until it is settled, and a reservation
 * counts like a failure. One whose process ends halfway stays, so it counts until the counter is forgotten
 * or, for a name and address, until a right password clears it.
 *
 * Every transaction here locks counters in the order of `limitKeys`, and a counter before its
 * reservations, so two sign-ins never wait for each other.
 */
export function postgresLoginLimits( db: Postgres, now = Date.now ): LoginLimits {
	async function wait( keys: Parameters<LoginLimits["wait"]>[0] ) {
		const hashed   = limitKeys( keys ).map( ( [ key ] ) => _hashed( key ) );
		const { rows } = await db.query( COUNTERS, [ hashed ] );
		return lockedSeconds( rows.map( _counter ), now() );
	}

	// A row another sign-in is using is skipped, not waited for.
	async function _forgetOld( time: number ) {
		await db.query(
			`DELETE FROM login_attempts WHERE id IN (
				SELECT id FROM login_attempts WHERE last_failed_at < $1 AND started_at < $1 AND NOT EXISTS (
					SELECT 1 FROM login_reservations WHERE attempt_id = login_attempts.id AND reserved_at >= $1
				) LIMIT 100 FOR UPDATE SKIP LOCKED
			)`,
			[ new Date( time - FORGET_AFTER ).toISOString() ]
		);
	}

	/** Locks the counter of `key`, creating it when there is none. */
	async function _lockCounter( query: Query, { key, kind }: Place, at: string ) {
		await query(
			`INSERT INTO login_attempts ( id, key, kind, failures, started_at, last_failed_at )
			VALUES ( $1, $2, $3, 0, $4, $5 ) ON CONFLICT ( key ) DO UPDATE SET kind = EXCLUDED.kind`,
			[ randomUUID(), key, kind, at, NEVER ]
		);
		// A statement of its own, so it sees what was settled while the first one waited.
		return _counter( ( await query( COUNTERS, [ [ key ] ] ) ).rows[ 0 ] );
	}

	/** Reserves every place, or returns the wait when one of their counters is locked. */
	function _reserve( places: Place[], time: number ) {
		const at = new Date( time ).toISOString();
		return db.transaction( async ( query ) => {
			const counters: Counter[] = [];
			for ( const place of places ) {
				counters.push( await _lockCounter( query, place, at ) );
			}
			const locked              = lockedSeconds( counters, time );
			if ( locked > 0 ) {
				return locked;
			}
			for ( const [ index, { id, key } ] of places.entries() ) {
				if ( expiresAt( counters[ index ] ) <= time ) {
					// Starts a new count. Attempts of the old one lose their place, so they cannot change it.
					await query(
						"DELETE FROM login_reservations USING login_attempts WHERE attempt_id = login_attempts.id AND key = $1",
						[ key ]
					);
					await query(
						"UPDATE login_attempts SET failures = 0, started_at = $2, last_failed_at = $3 WHERE key = $1",
						[ key, at, NEVER ]
					);
				}
				await query(
					"INSERT INTO login_reservations ( id, attempt_id, reserved_at ) SELECT $1, id, $3 FROM login_attempts WHERE key = $2",
					[ id, key, at ]
				);
			}
			return 0;
		} );
	}

	async function _settlePlace( query: Query, { id, key, kind }: Place, outcome: Outcome, time: number ) {
		await query( "SELECT 1 FROM login_attempts WHERE key = $1 FOR UPDATE", [ key ] );
		const settled = await query( "DELETE FROM login_reservations WHERE id = $1 RETURNING attempt_id", [
			id,
		] );
		if ( !settled.rows.length ) {
			return;
		}
		const counter = settled.rows[ 0 ].attempt_id;
		if ( outcome === "failed" ) {
			await query(
				`UPDATE login_attempts SET failures = failures + 1, last_failed_at = GREATEST( last_failed_at, $2 )
				WHERE id = $1`,
				[ counter, new Date( time ).toISOString() ]
			);
			return;
		}
		if ( outcome === "succeeded" && kind === "pair" ) {
			await query( "UPDATE login_attempts SET failures = 0, last_failed_at = $2 WHERE id = $1", [
				counter,
				NEVER,
			] );
			await query( "DELETE FROM login_reservations WHERE attempt_id = $1 AND reserved_at < $2", [
				counter,
				new Date( now() - ABANDONED_AFTER ).toISOString(),
			] );
		}
		await query(
			`DELETE FROM login_attempts WHERE id = $1 AND failures = 0
			AND NOT EXISTS ( SELECT 1 FROM login_reservations WHERE attempt_id = $1 )`,
			[ counter ]
		);
	}

	async function attempt( keys: Parameters<LoginLimits["attempt"]>[0] ) {
		const time    = now();
		// Without this first look, a locked visitor could keep adding rows for new usernames.
		const waiting = await wait( keys );
		if ( waiting > 0 ) {
			return waiting;
		}
		await _forgetOld( time );
		const places  = limitKeys( keys ).map( ( [ key, kind ] ) => ( { id: randomUUID(), key: _hashed( key ), kind } ) );
		const locked  = await _reserve( places, time );
		if ( locked > 0 ) {
			return locked;
		}
		let settled   = false;
		return {
			async finish( outcome: Outcome ) {
				if ( settled ) {
					return;
				}
				// Before the database answers: a wrong password that could not be settled must keep counting,
				// not be cancelled by a second call.
				settled = true;
				await db.transaction( async ( query ) => {
					for ( const place of places ) {
						await _settlePlace( query, place, outcome, time );
					}
				} );
			},
		};
	}

	return { attempt, wait };
}
