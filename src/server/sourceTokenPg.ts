import "server-only";
import { randomUUID } from "node:crypto";
import type { Postgres } from "./postgres.mjs";
import type { SourceTokenStorage } from "./sourceTokenStore";

// Remembered read tokens in PostgreSQL. sourceTokenStore.ts holds the rules and the SQLite counterpart.

const SESSION = "session_id = ( SELECT id FROM sessions WHERE token_hash = $1 )";

export function postgresSourceTokens( db: Postgres ): SourceTokenStorage {
	return {
		async list( session ) {
			const { rows } = await db.query(
				`SELECT source_id, sealed_token FROM source_tokens WHERE ${ SESSION }`,
				[ session ]
			);
			return rows.map( ( row ) => ( {
				sourceId: String( row.source_id ),
				sealed: row.sealed_token as Uint8Array | null,
			} ) );
		},

		async save( session, sourceId, sealed ) {
			// FOR KEY SHARE makes a sign-out and this wait for each other: the token goes with the session,
			// or finds none.
			const { rows } = await db.query(
				`INSERT INTO source_tokens ( id, session_id, source_id, sealed_token )
				SELECT $1, id, $2, $3 FROM sessions WHERE token_hash = $4 FOR KEY SHARE
				ON CONFLICT ( session_id, source_id ) DO UPDATE SET sealed_token = excluded.sealed_token
				RETURNING id`,
				[ randomUUID(), sourceId, sealed, session ]
			);
			return rows.length > 0;
		},

		async refuse( session, sourceId, sealed ) {
			await db.query(
				`UPDATE source_tokens SET sealed_token = NULL
				WHERE ${ SESSION } AND source_id = $2 AND sealed_token = $3`,
				[ session, sourceId, sealed ]
			);
		},

		async remove( session, sourceId ) {
			await db.query( `DELETE FROM source_tokens WHERE ${ SESSION } AND source_id = $2`, [
				session,
				sourceId,
			] );
		},
	};
}
