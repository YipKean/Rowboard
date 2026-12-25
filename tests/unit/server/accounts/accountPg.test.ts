import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { testPostgres } from "../../../support/testPostgres";
import { sessionOf } from "../../../support/serverSession";
import { createOwner, resetOwnerPassword } from "@/server/accounts/accountPg.mjs";
import { authorize } from "@/server/accounts/authorize";
import { createLoginLimits } from "@/server/accounts/loginLimits";
import { loginWith } from "@/server/accounts/sessions";
import { postgresSessions } from "@/server/accounts/sessionsPg";
import { workspacePg } from "@/server/workspacePg.mjs";

const UUID                              = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const { engine, connection, workspace } = testPostgres();
const db                                = workspacePg( connection );
const { accounts }                      = workspace;

after( () => engine.close() );
beforeEach( async () => {
	await db.query( "DELETE FROM users" );
	await db.query( "DELETE FROM login_attempts" );
	assert.deepEqual( await createOwner( db, " Owner1 ", "password1234" ), { ok: true, username: "owner1" } );
} );

function signIn( username: string, password = "password1234" ) {
	return workspace.login( username, password, "direct" );
}

async function member( username: string, role: string ) {
	const created = await accounts.create( username, "password1234", role );
	assert.ok( created.ok );
	return created.account.createdAt;
}

test( "every table has a uuid primary key", async () => {
	const { rows } = await db.query(
		`SELECT columns.table_name, columns.column_name, columns.data_type
		FROM information_schema.table_constraints AS constraints
		JOIN information_schema.key_column_usage AS keys USING ( constraint_name, table_name )
		JOIN information_schema.columns AS columns
			ON columns.table_name = keys.table_name AND columns.column_name = keys.column_name
		WHERE constraints.constraint_type = 'PRIMARY KEY' AND columns.table_schema = 'public' ORDER BY 1`
	);
	assert.deepEqual(
		rows,
		[
			"login_attempts",
			"login_reservations",
			"sessions",
			"source_tokens",
			"users",
			"workspace_documents",
			"workspace_schema",
		].map( ( table ) => ( { table_name: table, column_name: "id", data_type: "uuid" } ) )
	);
} );

test( "there is one owner, also when two are created at once", async () => {
	const second = await createOwner( db, "owner2", "password1234" );
	assert.match( second.ok ? "" : second.reason, /owner already exists/i );
	await db.query( "DELETE FROM users" );
	const both   = await Promise.all( [
		createOwner( db, "owner1", "password1234" ),
		createOwner( db, "owner2", "password1234" ),
	] );
	assert.deepEqual( both.map( ( { ok } ) => ok ).sort(), [ false, true ] );
	assert.equal( ( await accounts.list() ).length, 1 );
} );

test( "a sign-in stores only the token's hash and finds its user until it expires", async () => {
	const session  = sessionOf( await signIn( " OWNER1 " ) );
	assert.match( String( session.user.id ), UUID );
	assert.match( session.user.scope, /^[0-9a-f]{16}$/ );
	assert.deepEqual( await workspace.sessionUser( session.token ), session.user );
	const { rows } = await db.query( "SELECT token_hash FROM sessions" );
	assert.deepEqual( rows, [ { token_hash: createHash( "sha256" ).update( session.token ).digest( "hex" ) } ] );

	assert.equal( await workspace.sessionUser( "nope" ), null );
	assert.equal( await workspace.sessionUser( undefined ), null );
	await db.query( "UPDATE sessions SET expires_at = now() - interval '1 second'" );
	assert.equal( await workspace.sessionUser( session.token ), null );
	// The next sign-in clears it out.
	await signIn( "owner1" );
	assert.equal( ( await db.query( "SELECT 1 FROM sessions" ) ).rows.length, 1 );
} );

test( "wrong names and passwords are refused the same way, whatever they contain", async () => {
	for ( const [ username, password ] of [
		[ "owner1", "password12345" ],
		[ "nobody", "password1234" ],
		[ "own\u0000er", "password1234" ],
		[ "'; DROP TABLE users; --", "password1234" ],
	] ) {
		assert.equal( await signIn( username, password ), null );
	}
	assert.equal( ( await accounts.list() ).length, 1 );
} );

test( "signing out ends that session only", async () => {
	const first  = sessionOf( await signIn( "owner1" ) );
	const second = sessionOf( await signIn( "owner1" ) );
	await workspace.logout( first.token );
	await workspace.logout( undefined );
	assert.equal( await workspace.sessionUser( first.token ), null );
	assert.ok( await workspace.sessionUser( second.token ) );
} );

test( "accounts are created, listed, changed and removed under the shared rules", async () => {
	const createdAt = await member( "Editor1", "editor" );
	assert.deepEqual(
		( await accounts.list() ).map( ( { username, role } ) => `${ username }:${ role }` ),
		[ "owner1:owner", "editor1:editor" ]
	);
	assert.equal( ( await accounts.list() )[ 1 ].createdAt, createdAt );
	const codes     = [
		await accounts.create( "x", "password1234", "editor" ),
		await accounts.create( "editor2", "short", "editor" ),
		await accounts.create( "editor2", "password1234", "owner" ),
		await accounts.create( "editor1", "password1234", "viewer" ),
		await accounts.setRole( "editor1", "owner", createdAt ),
	].map( ( result ) => ( result.ok ? "ok" : result.error ) );
	assert.deepEqual( codes, [ "username", "password", "role", "taken", "role" ] );

	const session = sessionOf( await signIn( "editor1" ) );
	assert.deepEqual( await accounts.setRole( "editor1", "viewer", createdAt ), { ok: true } );
	assert.equal( ( await workspace.sessionUser( session.token ) )?.role, "viewer" );
	assert.deepEqual( await accounts.remove( "editor1", createdAt ), { ok: true } );
	assert.equal( await workspace.sessionUser( session.token ), null );
} );

test( "a change names the account it saw: another creation time, a bad one, or the owner is missing", async () => {
	await member( "editor1", "editor" );
	const [ owner ] = await accounts.list();
	for ( const [ username, createdAt ] of [
		[ "editor1", "2020-01-01T00:00:00.000Z" ],
		[ "editor1", "not a time" ],
		[ "owner1", owner.createdAt ],
		[ "nobody", owner.createdAt ],
	] ) {
		for ( const result of [
			await accounts.setRole( username, "viewer", createdAt ),
			await accounts.resetPassword( username, "password5678", createdAt ),
			await accounts.remove( username, createdAt ),
		] ) {
			assert.equal( result.ok ? "ok" : result.error, "missing" );
		}
	}
	assert.equal( ( await accounts.list() ).length, 2 );
} );

test( "a new password ends the old sessions and only that account's", async () => {
	const createdAt = await member( "editor1", "editor" );
	const editor    = sessionOf( await signIn( "editor1" ) );
	const owner     = sessionOf( await signIn( "owner1" ) );
	assert.deepEqual( await accounts.resetPassword( "editor1", "password5678", createdAt ), { ok: true } );
	assert.equal( await workspace.sessionUser( editor.token ), null );
	assert.ok( await workspace.sessionUser( owner.token ) );
	assert.equal( await signIn( "editor1" ), null );
	sessionOf( await signIn( "editor1", "password5678" ) );

	assert.equal( ( await resetOwnerPassword( db, "editor1", "password5678" ) ).ok, false );
	assert.equal( ( await resetOwnerPassword( db, "owner1", "password5678" ) ).ok, true );
	assert.equal( await workspace.sessionUser( owner.token ), null );
} );

test( "a password reset while the old one is being checked leaves no session", async () => {
	const sessions = postgresSessions( db );
	const reset    = {
		...sessions,
		async findUser( username: string ) {
			const user = await sessions.findUser( username );
			await resetOwnerPassword( db, "owner1", "password5678" );
			return user;
		},
	};
	assert.equal( await loginWith( reset, createLoginLimits(), "owner1", "password1234", "direct" ), null );
	assert.equal( ( await db.query( "SELECT 1 FROM sessions" ) ).rows.length, 0 );
} );

test( "roles decide what a request may do", async () => {
	await member( "viewer1", "viewer" );
	const { token } = sessionOf( await signIn( "viewer1" ) );
	const request   = new Request( "http://localhost/", { headers: { cookie: `dashboard_session=${ token }` } } );
	assert.ok( "user" in ( await authorize( workspace, request, "viewer" ) ) );
	const refused   = await authorize( workspace, request, "editor" );
	assert.equal( "response" in refused && refused.response.status, 403 );
	const stranger  = await authorize( workspace, new Request( "http://localhost/" ), "viewer" );
	assert.equal( "response" in stranger && stranger.response.status, 401 );
} );
