import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { testPostgres } from "../../support/testPostgres";
import { createOwner } from "@/server/accounts/accountPg.mjs";
import { workspacePg } from "@/server/workspacePg.mjs";

// The tables as the first version with accounts in PostgreSQL made them, which recorded no schema version.
const FIRST_VERSION = `
	CREATE TABLE IF NOT EXISTS users (
		id uuid PRIMARY KEY,
		username text NOT NULL UNIQUE,
		password_hash text NOT NULL,
		role text NOT NULL CHECK ( role IN ( 'owner', 'editor', 'viewer' ) ),
		created_at timestamptz NOT NULL,
		password_changed_at timestamptz NOT NULL
	);
	CREATE UNIQUE INDEX IF NOT EXISTS users_one_owner ON users ( role ) WHERE role = 'owner';
	CREATE TABLE IF NOT EXISTS sessions (
		id uuid PRIMARY KEY,
		token_hash text NOT NULL UNIQUE,
		user_id uuid NOT NULL REFERENCES users ( id ) ON DELETE CASCADE,
		created_at timestamptz NOT NULL,
		expires_at timestamptz NOT NULL
	);
	CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions ( user_id );
	CREATE TABLE IF NOT EXISTS login_attempts (
		id uuid PRIMARY KEY,
		key text NOT NULL UNIQUE,
		kind text NOT NULL,
		failures integer NOT NULL,
		started_at timestamptz NOT NULL,
		last_failed_at timestamptz NOT NULL
	);
	CREATE TABLE IF NOT EXISTS workspace_documents (
		id uuid PRIMARY KEY,
		name text NOT NULL UNIQUE,
		revision text NOT NULL,
		value text NOT NULL,
		updated_at timestamptz NOT NULL
	);
	INSERT INTO users VALUES ( gen_random_uuid(), 'owner1', 'hash', 'owner', now(), now() );
	INSERT INTO sessions SELECT gen_random_uuid(), 'token', id, now(), now() + interval '1 day' FROM users;
	INSERT INTO workspace_documents VALUES ( gen_random_uuid(), 'views', 'abc', '{"kept":true}', now() );`;

async function _database( context: TestContext, sql = "" ) {
	const { engine, connection } = testPostgres();
	context.after( () => engine.close() );
	await engine.exec( sql );
	const all                    = async () => {
		const { rows } = await engine.query<{ name: string }>(
			"SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1"
		);
		const tables   = rows.map( ( { name } ) => name );
		const contents = await Promise.all( tables.map( ( name ) => engine.query( `SELECT * FROM ${ name }` ) ) );
		return Object.fromEntries( tables.map( ( name, index ) => [ name, contents[ index ].rows ] ) );
	};
	return { engine, connection, all };
}

test( "an empty database is set up once, and a later start changes nothing", async ( context ) => {
	const { connection, all } = await _database( context );
	assert.ok( ( await createOwner( workspacePg( connection ), "owner1", "password1234" ) ).ok );
	const before              = await all();
	assert.equal( before.users.length, 1 );
	assert.equal( before.workspace_schema.length, 1 );
	await workspacePg( connection ).query( "SELECT 1" );
	assert.deepEqual( await all(), before );
} );

test( "tables from before versions were recorded keep their rows and get the new tables", async ( context ) => {
	const { connection, all } = await _database( context, FIRST_VERSION );
	const before              = await all();
	await workspacePg( connection ).query( "SELECT 1" );
	const after               = await all();
	assert.deepEqual( { ...after, ...before }, after );
	assert.deepEqual( after.login_reservations, [] );
	assert.equal( ( after.workspace_schema[ 0 ] as { version: number } ).version, 1 );
} );

const INCOMPATIBLE: Record<string, [string, RegExp]> = {
	"any role": [ "ALTER TABLE users DROP CONSTRAINT users_role_check", /"users".*CHECK/ ],
	"another role": [
		`ALTER TABLE users DROP CONSTRAINT users_role_check;
		ALTER TABLE users ADD CHECK ( role IN ( 'owner', 'editor', 'viewer', 'admin' ) )`,
		/"users".*CHECK/,
	],
	"unchecked old roles": [
		`ALTER TABLE users DROP CONSTRAINT users_role_check;
		ALTER TABLE users ADD CHECK ( role IN ( 'owner', 'editor', 'viewer' ) ) NOT VALID`,
		/"users".*CHECK/,
	],
	"two owners": [ "DROP INDEX users_one_owner", /"users".*UNIQUE \(role\)/ ],
	"repeated usernames": [
		"ALTER TABLE users DROP CONSTRAINT users_username_key",
		/"users".*UNIQUE \(username\)/,
	],
	"repeated documents": [
		`ALTER TABLE workspace_documents DROP CONSTRAINT workspace_documents_name_key;
		CREATE UNIQUE INDEX ON workspace_documents ( name ) WHERE name = 'views'`,
		/"workspace_documents".*UNIQUE \(name\)/,
	],
	"sessions that outlive their account": [
		`ALTER TABLE sessions DROP CONSTRAINT sessions_user_id_fkey;
		ALTER TABLE sessions ADD FOREIGN KEY ( user_id ) REFERENCES users ( id )`,
		/"sessions".*ON DELETE CASCADE/,
	],
	"repeated remembered tokens": [
		`CREATE TABLE source_tokens (
			id uuid PRIMARY KEY,
			session_id uuid NOT NULL UNIQUE REFERENCES sessions ( id ) ON DELETE CASCADE,
			source_id text NOT NULL,
			sealed_token bytea
		)`,
		/"source_tokens".*lacks: UNIQUE \(session_id, source_id\)\./,
	],
	"text ids": [ "ALTER TABLE workspace_documents ALTER id TYPE text", /"workspace_documents".*id uuid/ ],
	"no primary key": [
		"ALTER TABLE login_attempts DROP CONSTRAINT login_attempts_pkey",
		/"login_attempts".*PRIMARY KEY/,
	],
	"a newer version": [
		"CREATE TABLE workspace_schema ( id uuid PRIMARY KEY, version integer NOT NULL ); INSERT INTO workspace_schema VALUES ( gen_random_uuid(), 2 )",
		/schema version 2, and this Rowboard needs 1/,
	],
	"no version": [
		"CREATE TABLE workspace_schema ( id uuid PRIMARY KEY, version integer NOT NULL )",
		/schema version none/,
	],
};

for ( const [ name, [ change, problem ] ] of Object.entries( INCOMPATIBLE ) ) {
	test( `a database with ${ name } is refused and left as it is`, async ( context ) => {
		const { connection, all } = await _database( context, `${ FIRST_VERSION } ${ change };` );
		const before              = await all();
		const db                  = workspacePg( connection );
		// Every time, not only the first.
		for ( let attempt = 0; attempt < 2; attempt++ ) {
			await assert.rejects( db.query( "DELETE FROM users" ), ( error: Error ) => {
				assert.match( error.message, problem );
				assert.match( error.message, /Nothing was changed\..*migrate/ );
				return true;
			} );
		}
		assert.deepEqual( await all(), before );
	} );
}

test( "a table of another program is refused with the reason", async ( context ) => {
	const { connection, all } = await _database(
		context,
		"CREATE TABLE users ( id integer PRIMARY KEY, email text )"
	);
	await assert.rejects( workspacePg( connection ).query( "SELECT 1" ), /"users" in the database lacks: id uuid/ );
	assert.deepEqual( await all(), { users: [] } );
} );
