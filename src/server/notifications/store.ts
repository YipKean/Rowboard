import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Wording } from "./classify";
import type { IncomingNotification } from "./incoming";

/** The part of a PostgreSQL client the store needs. `pg` and the test engine both fit. */
export type Query = ( text: string, values?: unknown[] ) => Promise<{ rows: Record<string, unknown>[] }>;

export type Cursor = { receivedAt: string; receiptId: string };

// One statement, so a half-made table cannot be left behind. The last constraint is also the
// index that lists a source's newest first.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS notification_events (
	receipt_id uuid PRIMARY KEY,
	source_id text NOT NULL,
	received_at timestamptz NOT NULL,
	event_id uuid NOT NULL,
	content_hash text NOT NULL,
	package_name text NOT NULL,
	app_name text NOT NULL,
	title text NOT NULL,
	text text NOT NULL,
	big_text text,
	posted_at bigint NOT NULL,
	UNIQUE ( source_id, event_id ),
	UNIQUE ( source_id, received_at, receipt_id )
)`;

// Two first requests at once can both try to create the table. The loser gets one of these.
const CREATED_ELSEWHERE = new Set( [ "23505", "42P07" ] );

// The start of each text, for the rules. The same in both reads, so a list and its detail agree.
const COLUMNS = `receipt_id, received_at, package_name, app_name, title, posted_at::text AS posted_at,
	left( text, 4096 ) AS rule_text, left( big_text, 4096 ) AS rule_big_text`;

function _wording( row: Record<string, unknown> ): Wording {
	return {
		title: String( row.title ),
		text: String( row.rule_text ),
		bigText: row.rule_big_text === null ? null : String( row.rule_big_text ),
	};
}

function _item( row: Record<string, unknown> ) {
	return {
		receiptId: String( row.receipt_id ),
		receivedAt: new Date( row.received_at as string | Date ).toISOString(),
		packageName: row.package_name,
		appName: row.app_name,
		title: row.title,
		text: row.text,
		postedAt: Number( row.posted_at ),
	};
}

function _stored( row: Record<string, unknown> ) {
	return { item: _item( row ), wording: _wording( row ) };
}

export type StoredNotification = ReturnType<typeof _stored>;

export function createNotificationStore( query: Query ) {
	let table: Promise<void> | null = null;

	async function _createTable() {
		try {
			await query( CREATE_TABLE );
		} catch ( error ) {
			if ( !CREATED_ELSEWHERE.has( String( ( error as { code?: unknown } ).code ) ) ) {
				throw error;
			}
		}
	}

	async function _run( text: string, values: unknown[] = [] ) {
		table ??= _createTable().catch( ( error ) => {
			table = null;
			throw error;
		} );
		await table;
		return ( await query( text, values ) ).rows;
	}

	return {
		/** Saves once per source and event. The phone resends after a lost reply, so a repeat is not an error. */
		async save( sourceId: string, item: IncomingNotification ) {
			const { eventId, packageName, appName, title, text, bigText, postedAt } = item;
			const receiptId                                                         = randomUUID();
			const contentHash                                                       = createHash( "sha256" ).update( JSON.stringify( item ) ).digest( "hex" );
			const inserted                                                          = await _run(
				`INSERT INTO notification_events
					( receipt_id, source_id, received_at, event_id, content_hash, package_name, app_name, title, text, big_text, posted_at )
				VALUES ( $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11 )
				ON CONFLICT ( source_id, event_id ) DO NOTHING RETURNING receipt_id`,
				[
					receiptId,
					sourceId,
					new Date().toISOString(),
					eventId,
					contentHash,
					packageName,
					appName,
					title,
					text,
					bigText,
					postedAt,
				]
			);
			if ( inserted.length ) {
				return { outcome: "saved" as const, receiptId };
			}
			const [ existing ]                                                      = await _run(
				"SELECT receipt_id, content_hash FROM notification_events WHERE source_id = $1 AND event_id = $2",
				[ sourceId, eventId ]
			);
			if ( !existing ) {
				throw new Error( "The event was removed while it was being saved." );
			}
			return existing.content_hash === contentHash
				? { outcome: "duplicate" as const, receiptId: String( existing.receipt_id ) }
				: { outcome: "conflict" as const };
		},

		async list(
			sourceId: string,
			options: { limit: number; before: Cursor | null; packageName: string | null }
		) {
			const { limit, before, packageName } = options;
			const rows                           = await _run(
				`SELECT ${ COLUMNS }, left( text, 240 ) AS text FROM notification_events
				WHERE source_id = $1
					AND ( $2::text IS NULL OR package_name = $2 )
					AND ( $3::timestamptz IS NULL OR ( received_at, receipt_id ) < ( $3::timestamptz, $4::uuid ) )
				ORDER BY received_at DESC, receipt_id DESC LIMIT $5`,
				[ sourceId, packageName, before?.receivedAt ?? null, before?.receiptId ?? null, limit + 1 ]
			);
			const items                          = rows.slice( 0, limit ).map( _stored );
			const last                           = items.at( -1 );
			return { items, next: rows.length > limit && last ? ( last.item as Cursor ) : null };
		},

		async get( sourceId: string, receiptId: string ) {
			const [ row ] = await _run(
				`SELECT ${ COLUMNS }, text FROM notification_events WHERE source_id = $1 AND receipt_id = $2`,
				[ sourceId, receiptId ]
			);
			return row ? _stored( row ) : null;
		},

		async apps( sourceId: string ) {
			const rows = await _run(
				`SELECT package_name, max( app_name ) AS app_name FROM notification_events
				WHERE source_id = $1 GROUP BY package_name ORDER BY 2, 1 LIMIT 1000`,
				[ sourceId ]
			);
			return rows.map( ( row ) => ( { packageName: row.package_name, appName: row.app_name } ) );
		},
	};
}

export type NotificationStore = ReturnType<typeof createNotificationStore>;
