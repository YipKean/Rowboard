import "server-only";
import { openPostgres, type Postgres } from "./postgres.mjs";

let connected: { url: string; db: Postgres } | null = null;

/** The one connection pool of this server process, shared by everything that uses DATABASE_URL. */
export function postgresDatabase( url: string ) {
	if ( connected?.url !== url ) {
		connected = { url, db: openPostgres( url ) };
	}
	return connected.db;
}
