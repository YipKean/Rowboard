import { PGlite } from "@electric-sql/pglite";
import { postgresWorkspace } from "../../src/server/workspace";
import type { Postgres, Query } from "../../src/server/postgres.mjs";

/** The PostgreSQL engine the unit tests use, in this process. It has one connection, so it runs one thing at a time. */
export function testPostgres() {
	const engine               = new PGlite();
	const connection: Postgres = {
		query: ( text, values ) => engine.query<Record<string, unknown>>( text, values ),
		transaction: ( work ) =>
			engine.transaction( ( open ) =>
				work( ( ( text, values ) => open.query( text, values ) ) as Query )
			) as ReturnType<typeof work>,
	};
	return { engine, connection, workspace: postgresWorkspace( connection ) };
}
