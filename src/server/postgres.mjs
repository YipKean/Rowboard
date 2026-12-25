// Plain JavaScript, so scripts/createOwner.mjs can import it with `node`. Keep postgres.d.mts in sync.
import pg from "pg";

function _ignore() {}

/** A small pool for the PostgreSQL database at `url`. It connects on first use, within `connectMillis`. */
export function openPostgres( url, connectMillis = 8000 ) {
	const pool = new pg.Pool( {
		connectionString: url,
		max: 3,
		idleTimeoutMillis: 5000,
		connectionTimeoutMillis: connectMillis,
		query_timeout: 8000,
	} );
	// Without a listener, a connection the database closes while idle would end the process.
	pool.on( "error", () => console.warn( "An idle database connection was closed." ) );

	return {
		query: ( text, values ) => pool.query( text, values ),

		/** Runs `work` in one transaction. `work` must use the query function it is given. */
		async transaction( work ) {
			const client = await pool.connect();
			let broken;
			// The pool listens only while a connection is idle. A lost one still fails the next query.
			client.on( "error", _ignore );
			try {
				await client.query( "BEGIN" );
				const result = await work( ( text, values ) => client.query( text, values ) );
				await client.query( "COMMIT" );
				return result;
			} catch ( error ) {
				// A connection that cannot roll back is closed, not reused in the middle of a transaction.
				await client.query( "ROLLBACK" ).catch( ( failure ) => {
					broken = failure;
				} );
				throw error;
			} finally {
				client.off( "error", _ignore );
				client.release( broken );
			}
		},

		close: () => pool.end(),
	};
}
