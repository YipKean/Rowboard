// The workspace's tables in PostgreSQL, for DATA_DIR=database. Shared by the owner CLI and the server,
// so plain JavaScript. Keep workspacePg.d.mts in sync. workspaceDb.mjs is the SQLite counterpart.

const TABLES = [
	`CREATE TABLE IF NOT EXISTS users (
		id uuid PRIMARY KEY,
		username text NOT NULL UNIQUE,
		password_hash text NOT NULL,
		role text NOT NULL CHECK ( role IN ( 'owner', 'editor', 'viewer' ) ),
		created_at timestamptz NOT NULL,
		password_changed_at timestamptz NOT NULL
	)`,
	"CREATE UNIQUE INDEX IF NOT EXISTS users_one_owner ON users ( role ) WHERE role = 'owner'",
	`CREATE TABLE IF NOT EXISTS sessions (
		id uuid PRIMARY KEY,
		token_hash text NOT NULL UNIQUE,
		user_id uuid NOT NULL REFERENCES users ( id ) ON DELETE CASCADE,
		created_at timestamptz NOT NULL,
		expires_at timestamptz NOT NULL
	)`,
	"CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions ( user_id )",
	`CREATE TABLE IF NOT EXISTS login_attempts (
		id uuid PRIMARY KEY,
		key text NOT NULL UNIQUE,
		kind text NOT NULL,
		failures integer NOT NULL,
		started_at timestamptz NOT NULL,
		last_failed_at timestamptz NOT NULL
	)`,
	// "value" is the JSON text as it was checked, and "revision" its hash. It is not jsonb, which
	// refuses some texts that JSON allows and would change the hash by reordering keys.
	`CREATE TABLE IF NOT EXISTS workspace_documents (
		id uuid PRIMARY KEY,
		name text NOT NULL UNIQUE,
		revision text NOT NULL,
		value text NOT NULL,
		updated_at timestamptz NOT NULL
	)`,
];

// Any fixed number. Two servers starting at once would otherwise create the same table together and fail.
const SETUP_LOCK = 7146001;

/** `db` with the workspace tables created before its first statement. */
export function workspacePg( db ) {
	let ready = null;

	function _ready() {
		ready ??= db
			.transaction( async ( query ) => {
				await query( `SELECT pg_advisory_xact_lock( ${ SETUP_LOCK } )` );
				for ( const statement of TABLES ) {
					await query( statement );
				}
			} )
			.catch( ( error ) => {
				ready = null;
				throw error;
			} );
		return ready;
	}

	return {
		async query( text, values ) {
			await _ready();
			return db.query( text, values );
		},
		async transaction( work ) {
			await _ready();
			return db.transaction( work );
		},
	};
}
