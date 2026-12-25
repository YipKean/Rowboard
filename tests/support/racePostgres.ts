import { randomBytes } from "node:crypto";
import pg from "pg";

/** A disposable PostgreSQL server for tests that need several connections, such as the one CI starts. */
export const racePostgresUrl = process.env.TEST_POSTGRES_URL?.trim() ?? "";

export const needsRacePostgres = racePostgresUrl
	? false
	: "Set TEST_POSTGRES_URL to a disposable PostgreSQL server.";

/** An empty schema of its own on that server, so a run touches nothing else there. */
export async function raceSchema() {
	const name  = `rowboard_test_${ randomBytes( 6 ).toString( "hex" ) }`;
	const admin = new pg.Client( { connectionString: racePostgresUrl } );
	await admin.connect();
	await admin.query( `CREATE SCHEMA ${ name }` );
	const url   = new URL( racePostgresUrl );
	url.searchParams.set( "options", `-c search_path=${ name }` );
	url.searchParams.set( "application_name", name );

	/** A plain connection, for holding a lock while other connections wait. */
	async function connect() {
		const client = new pg.Client( { connectionString: url.href } );
		await client.connect();
		return client;
	}

	/** Resolves once `count` connections of this schema wait for a lock. */
	async function waiting( count = 1 ) {
		for ( let attempt = 0; attempt < 200; attempt++ ) {
			const { rows } = await admin.query(
				"SELECT count( * )::int AS held FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
				[ name ]
			);
			if ( rows[ 0 ].held >= count ) {
				return;
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
		}
		throw new Error( `No ${ count } connections waited for a lock.` );
	}

	async function drop() {
		await admin.query( `DROP SCHEMA ${ name } CASCADE` );
		await admin.end();
	}

	return { url: url.href, connect, waiting, drop };
}
