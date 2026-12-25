// The workspace's tables in PostgreSQL, for DATA_DIR=database. Shared by the owner CLI and the server,
// so plain JavaScript. Keep workspacePg.d.mts in sync. workspaceDb.mjs is the SQLite counterpart.
import { randomUUID } from "node:crypto";

// The version of the tables below. Raise it with any change to an existing table, and add the migration.
const SCHEMA_VERSION = 1;

/**
 * Every table: how it is made, and what an existing one must have, as FACTS describes it. The code relies
 * on these facts, for example on one row per username. Other columns and indexes are left alone.
 */
const TABLES = {
	users: {
		create: [
			`CREATE TABLE users (
				id uuid PRIMARY KEY,
				username text NOT NULL UNIQUE,
				password_hash text NOT NULL,
				role text NOT NULL CHECK ( role IN ( 'owner', 'editor', 'viewer' ) ),
				created_at timestamptz NOT NULL,
				password_changed_at timestamptz NOT NULL
			)`,
			"CREATE UNIQUE INDEX users_one_owner ON users ( role ) WHERE role = 'owner'",
		],
		facts: [
			"id uuid NOT NULL",
			"username text NOT NULL",
			"password_hash text NOT NULL",
			"role text NOT NULL",
			"created_at timestamp with time zone NOT NULL",
			"password_changed_at timestamp with time zone NOT NULL",
			"PRIMARY KEY (id)",
			"UNIQUE (username)",
			"UNIQUE (role) WHERE (role = 'owner'::text)",
			"CHECK ((role = ANY (ARRAY['owner'::text, 'editor'::text, 'viewer'::text])))",
		],
	},
	sessions: {
		create: [
			`CREATE TABLE sessions (
				id uuid PRIMARY KEY,
				token_hash text NOT NULL UNIQUE,
				user_id uuid NOT NULL REFERENCES users ( id ) ON DELETE CASCADE,
				created_at timestamptz NOT NULL,
				expires_at timestamptz NOT NULL
			)`,
			"CREATE INDEX sessions_user_id ON sessions ( user_id )",
		],
		facts: [
			"id uuid NOT NULL",
			"token_hash text NOT NULL",
			"user_id uuid NOT NULL",
			"created_at timestamp with time zone NOT NULL",
			"expires_at timestamp with time zone NOT NULL",
			"PRIMARY KEY (id)",
			"UNIQUE (token_hash)",
			"FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE",
		],
	},
	// Read tokens a sign-in chose to remember, sealed by sourceTokenStore.ts. They go with their session.
	// NULL once the source refused the token.
	source_tokens: {
		create: [
			`CREATE TABLE source_tokens (
				id uuid PRIMARY KEY,
				session_id uuid NOT NULL REFERENCES sessions ( id ) ON DELETE CASCADE,
				source_id text NOT NULL,
				sealed_token bytea,
				UNIQUE ( session_id, source_id )
			)`,
		],
		facts: [
			"id uuid NOT NULL",
			"session_id uuid NOT NULL",
			"source_id text NOT NULL",
			"sealed_token bytea",
			"PRIMARY KEY (id)",
			"UNIQUE (session_id, source_id)",
			"FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE",
		],
	},
	login_attempts: {
		create: [
			`CREATE TABLE login_attempts (
				id uuid PRIMARY KEY,
				key text NOT NULL UNIQUE,
				kind text NOT NULL,
				failures integer NOT NULL,
				started_at timestamptz NOT NULL,
				last_failed_at timestamptz NOT NULL
			)`,
		],
		facts: [
			"id uuid NOT NULL",
			"key text NOT NULL",
			"kind text NOT NULL",
			"failures integer NOT NULL",
			"started_at timestamp with time zone NOT NULL",
			"last_failed_at timestamp with time zone NOT NULL",
			"PRIMARY KEY (id)",
			"UNIQUE (key)",
		],
	},
	// Sign-ins whose password is still being checked, one row for each counter they reserve a try in.
	login_reservations: {
		create: [
			`CREATE TABLE login_reservations (
				id uuid PRIMARY KEY,
				attempt_id uuid NOT NULL REFERENCES login_attempts ( id ) ON DELETE CASCADE,
				reserved_at timestamptz NOT NULL
			)`,
			"CREATE INDEX login_reservations_attempt_id ON login_reservations ( attempt_id )",
		],
		facts: [
			"id uuid NOT NULL",
			"attempt_id uuid NOT NULL",
			"reserved_at timestamp with time zone NOT NULL",
			"PRIMARY KEY (id)",
			"FOREIGN KEY (attempt_id) REFERENCES login_attempts(id) ON DELETE CASCADE",
		],
	},
	// "value" is the JSON text as it was checked, and "revision" its hash. It is not jsonb, which
	// refuses some texts that JSON allows and would change the hash by reordering keys.
	workspace_documents: {
		create: [
			`CREATE TABLE workspace_documents (
				id uuid PRIMARY KEY,
				name text NOT NULL UNIQUE,
				revision text NOT NULL,
				value text NOT NULL,
				updated_at timestamptz NOT NULL
			)`,
		],
		facts: [
			"id uuid NOT NULL",
			"name text NOT NULL",
			"revision text NOT NULL",
			"value text NOT NULL",
			"updated_at timestamp with time zone NOT NULL",
			"PRIMARY KEY (id)",
			"UNIQUE (name)",
		],
	},
	// One row. Databases set up before it existed have the tables above without it.
	workspace_schema: {
		create: [ "CREATE TABLE workspace_schema ( id uuid PRIMARY KEY, version integer NOT NULL )" ],
		facts: [ "id uuid NOT NULL", "version integer NOT NULL", "PRIMARY KEY (id)" ],
	},
};

// The columns, constraints and single-column unique indexes of the tables in $1, in PostgreSQL's own words.
const FACTS = `
	WITH tables AS ( SELECT name, to_regclass( name ) AS oid FROM unnest( $1::text[] ) AS name )
	SELECT tables.name, attname || ' ' || format_type( atttypid, atttypmod )
		|| CASE WHEN attnotnull THEN ' NOT NULL' ELSE '' END AS fact
	FROM tables JOIN pg_attribute ON attrelid = tables.oid WHERE attnum > 0 AND NOT attisdropped
	UNION ALL
	SELECT tables.name, pg_get_constraintdef( pg_constraint.oid )
	FROM tables JOIN pg_constraint ON conrelid = tables.oid WHERE contype IN ( 'p', 'f', 'c' )
	UNION ALL
	SELECT tables.name, 'UNIQUE (' || (
		SELECT string_agg( pg_get_indexdef( indexrelid, key, true ), ', ' ORDER BY key )
		FROM generate_series( 1, indnkeyatts ) AS key
	) || ')' || coalesce( ' WHERE ' || pg_get_expr( indpred, indrelid ), '' )
	FROM tables JOIN pg_index ON indrelid = tables.oid
	WHERE indisunique AND indisvalid AND indimmediate`;

// Any fixed number. Two servers starting at once would otherwise create the same table together and fail.
const SETUP_LOCK = 7146001;

function _unusable( problem ) {
	return new Error(
		`${ problem } Nothing was changed. Use a Rowboard version that fits this database, or back it up and migrate it first.`
	);
}

async function _checkVersion( query ) {
	const { rows } = await query( "SELECT version FROM workspace_schema" );
	if ( rows.length !== 1 || rows[ 0 ].version !== SCHEMA_VERSION ) {
		const found = rows.map( ( { version } ) => version ).join( ", " ) || "none";
		throw _unusable(
			`The database has schema version ${ found }, and this Rowboard needs ${ SCHEMA_VERSION }.`
		);
	}
}

/** Creates the tables that are missing. One that exists is checked and never changed. */
async function _setUp( query ) {
	await query( `SELECT pg_advisory_xact_lock( ${ SETUP_LOCK } )` );
	const names    = Object.keys( TABLES );
	const found    = await query(
		"SELECT name FROM unnest( $1::text[] ) AS name WHERE to_regclass( name ) IS NOT NULL",
		[ names ]
	);
	const existing = new Set( found.rows.map( ( { name } ) => name ) );
	// First, because the tables of another version may differ.
	if ( existing.has( "workspace_schema" ) ) {
		await _checkVersion( query );
	}
	const { rows } = await query( FACTS, [ [ ...existing ] ] );
	for ( const table of names.filter( ( name ) => existing.has( name ) ) ) {
		const facts   = new Set( rows.filter( ( { name } ) => name === table ).map( ( { fact } ) => fact ) );
		const missing = TABLES[ table ].facts.filter( ( fact ) => !facts.has( fact ) );
		if ( missing.length ) {
			throw _unusable( `The table "${ table }" in the database lacks: ${ missing.join( "; " ) }.` );
		}
	}
	for ( const name of names.filter( ( table ) => !existing.has( table ) ) ) {
		for ( const statement of TABLES[ name ].create ) {
			await query( statement );
		}
	}
	if ( !existing.has( "workspace_schema" ) ) {
		await query( "INSERT INTO workspace_schema ( id, version ) VALUES ( $1, $2 )", [
			randomUUID(),
			SCHEMA_VERSION,
		] );
	}
}

/** `db` with the workspace tables created, or checked when they exist, before its first statement. */
export function workspacePg( db ) {
	let ready = null;

	function _ready() {
		ready ??= db.transaction( _setUp ).catch( ( error ) => {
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
