import "server-only";
import { randomUUID } from "node:crypto";
import { revisionOf, type DocumentStorage } from "./documentStore";
import type { Postgres } from "./postgres.mjs";

export function postgresDocuments( db: Pick<Postgres, "query"> ): DocumentStorage {
	return {
		async read( name ) {
			const { rows } = await db.query( "SELECT value FROM workspace_documents WHERE name = $1", [ name ] );
			return rows[ 0 ] ? String( rows[ 0 ].value ) : "";
		},

		// One statement either way, so of two writers that started from the same revision one is refused.
		async replace( name, baseRevision, text ) {
			const now      = new Date().toISOString();
			const { rows } = baseRevision
				? await db.query(
						`UPDATE workspace_documents SET value = $3, revision = $4, updated_at = $5
						WHERE name = $1 AND revision = $2 RETURNING id`,
						[ name, baseRevision, text, revisionOf( text ), now ]
					)
				: await db.query(
						`INSERT INTO workspace_documents ( id, name, value, revision, updated_at )
						VALUES ( $1, $2, $3, $4, $5 ) ON CONFLICT ( name ) DO NOTHING RETURNING id`,
						[ randomUUID(), name, text, revisionOf( text ), now ]
					);
			return rows.length > 0;
		},
	};
}
