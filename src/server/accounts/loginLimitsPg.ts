import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Postgres } from "../postgres.mjs";
import { expiresAt, limitKeys, lockedSeconds, type Counter, type LoginLimits } from "./loginLimits";

// Longer than any counter in loginLimits.ts is remembered.
const FORGET_AFTER = 24 * 60 * 60_000;

function _counter( row: Record<string, unknown> ): Counter {
	return {
		kind: row.kind as Counter["kind"],
		startedAt: new Date( row.started_at as Date ).getTime(),
		failures: Number( row.failures ),
		lastFailedAt: new Date( row.last_failed_at as Date ).getTime(),
		pending: new Set(),
	};
}

// Hashed, so the table lists no usernames or addresses.
function _hashed( key: string ) {
	return createHash( "sha256" ).update( key ).digest( "hex" );
}

/**
 * The limits of loginLimits.ts, counted in PostgreSQL for hosts that answer requests from several
 * processes. An attempt counts as failed from the start and is taken back when it was not, so one whose
 * process ends halfway stays counted.
 */
export function postgresLoginLimits( db: Postgres, now = Date.now ): LoginLimits {
	async function wait( keys: Parameters<LoginLimits["wait"]>[0] ) {
		const hashed   = limitKeys( keys ).map( ( [ key ] ) => _hashed( key ) );
		const { rows } = await db.query( "SELECT * FROM login_attempts WHERE key = ANY( $1 )", [ hashed ] );
		return lockedSeconds( rows.map( _counter ), now() );
	}

	// A row another sign-in is using is skipped, not waited for.
	async function _forgetOld( time: number ) {
		await db.query(
			`DELETE FROM login_attempts WHERE id IN (
				SELECT id FROM login_attempts WHERE last_failed_at < $1 LIMIT 100 FOR UPDATE SKIP LOCKED
			)`,
			[ new Date( time - FORGET_AFTER ).toISOString() ]
		);
	}

	/** Counts one failure under every key, or returns the wait when one of them is locked. */
	function _reserve( entries: { key: string; kind: string }[], time: number ) {
		const at = new Date( time ).toISOString();
		return db.transaction( async ( query ) => {
			const counters: Counter[] = [];
			// Each statement locks its row. The order is always the same, so two sign-ins never wait for each other.
			for ( const { key, kind } of entries ) {
				const { rows } = await query(
					`INSERT INTO login_attempts ( id, key, kind, failures, started_at, last_failed_at )
					VALUES ( $1, $2, $3, 0, $4, $4 )
					ON CONFLICT ( key ) DO UPDATE SET kind = EXCLUDED.kind RETURNING *`,
					[ randomUUID(), key, kind, at ]
				);
				counters.push( _counter( rows[ 0 ] ) );
			}
			const locked              = lockedSeconds( counters, time );
			if ( locked > 0 ) {
				return locked;
			}
			for ( const [ index, { key } ] of entries.entries() ) {
				const old     = counters[ index ];
				const expired = expiresAt( old ) <= time;
				await query(
					"UPDATE login_attempts SET failures = $2, started_at = $3, last_failed_at = $4 WHERE key = $1",
					[
						key,
						expired ? 1 : old.failures + 1,
						expired ? at : new Date( old.startedAt ).toISOString(),
						at,
					]
				);
			}
			return 0;
		} );
	}

	async function attempt( keys: Parameters<LoginLimits["attempt"]>[0] ) {
		const time    = now();
		// Without this first look, a locked visitor could keep adding rows for new usernames.
		const waiting = await wait( keys );
		if ( waiting > 0 ) {
			return waiting;
		}
		await _forgetOld( time );
		const entries = limitKeys( keys ).map( ( [ key, kind ] ) => ( { key: _hashed( key ), kind } ) );
		const locked  = await _reserve( entries, time );
		if ( locked > 0 ) {
			return locked;
		}
		let settled   = false;
		return {
			async finish( outcome: "failed" | "succeeded" | "cancelled" ) {
				if ( settled ) {
					return;
				}
				settled = true;
				if ( outcome === "failed" ) {
					return;
				}
				for ( const { key, kind } of entries ) {
					await db.query(
						outcome === "succeeded" && kind === "pair"
							? "DELETE FROM login_attempts WHERE key = $1"
							: "UPDATE login_attempts SET failures = failures - 1 WHERE key = $1 AND failures > 0",
						[ key ]
					);
				}
			},
		};
	}

	return { attempt, wait };
}
