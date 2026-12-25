import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import {
	createOwner,
	hashPassword,
	openAccountDb,
	resetOwnerPassword,
} from "@/server/accounts/accountDb.mjs";
import { closeWorkspaceDatabases } from "@/server/workspaceDatabase";
import { sessionOf } from "../../../support/serverSession";
import { createLoginLimits } from "@/server/accounts/loginLimits";
import { cacheScope, login, logout, sessionUser } from "@/server/accounts/sessions";

const opened: DatabaseSync[] = [];

function track( db: DatabaseSync ) {
	opened.push( db );
	return db;
}

async function tempDir( context: { after( fn: () => Promise<void> ): void } ) {
	const dir = await mkdtemp( path.join( tmpdir(), "sessions-" ) );
	context.after( async () => {
		closeWorkspaceDatabases();
		for ( const db of opened.splice( 0 ) ) {
			db.close();
		}
		await rm( dir, { recursive: true, force: true } );
	} );
	const db  = openAccountDb( dir );
	await createOwner( db, "owner", "password1234" );
	db.close();
	return dir;
}

function hashOf( token: string ) {
	return createHash( "sha256" ).update( token ).digest( "hex" );
}

test( "login refuses an unknown user and a wrong password the same way", async ( context ) => {
	const dir = await tempDir( context );
	assert.equal( await login( dir, "nobody", "password1234" ), null );
	assert.equal( await login( dir, "owner", "password12345" ), null );
	assert.equal( await login( dir, "owner", 1234 ), null );
	assert.equal( await login( dir, undefined, "password1234" ), null );
} );

test( "login returns a token for the right password and stores only its hash", async ( context ) => {
	const dir     = await tempDir( context );
	const session = sessionOf( await login( dir, " OWNER ", "password1234" ) );
	const scope   = session.user.scope;
	assert.deepEqual( session.user, { id: 1, username: "owner", role: "owner", scope } );
	assert.match( scope, /^[0-9a-f]{16}$/ );
	assert.match( session.token, /^[A-Za-z0-9_-]{43}$/ );
	const days    = ( Date.parse( session.expiresAt ) - Date.now() ) / 86_400_000;
	assert.ok( days > 29.99 && days <= 30 );
	assert.deepEqual( sessionUser( dir, session.token ), { id: 1, username: "owner", role: "owner", scope } );

	const db = track( openAccountDb( dir ) );
	assert.deepEqual(
		db
			.prepare( "SELECT token_hash FROM sessions" )
			.all()
			.map( ( row ) => row.token_hash ),
		[ hashOf( session.token ) ]
	);
} );

test( "sessionUser refuses unknown tokens and deletes an expired session", async ( context ) => {
	const dir     = await tempDir( context );
	const session = sessionOf( await login( dir, "owner", "password1234" ) );
	assert.equal( sessionUser( dir, undefined ), null );
	assert.equal( sessionUser( dir, "not-a-token" ), null );

	const db = track( openAccountDb( dir ) );
	db.prepare( "UPDATE sessions SET expires_at = ?" ).run( new Date( Date.now() - 1000 ).toISOString() );
	assert.equal( sessionUser( dir, session.token ), null );
	assert.equal( db.prepare( "SELECT count(*) AS total FROM sessions" ).get()?.total, 0 );
} );

test( "login deletes expired sessions of anyone", async ( context ) => {
	const dir  = await tempDir( context );
	sessionOf( await login( dir, "owner", "password1234" ) );
	const db   = track( openAccountDb( dir ) );
	db.prepare( "UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'" ).run();
	const next = sessionOf( await login( dir, "owner", "password1234" ) );
	assert.deepEqual(
		db
			.prepare( "SELECT token_hash FROM sessions" )
			.all()
			.map( ( row ) => row.token_hash ),
		[ hashOf( next.token ) ]
	);
} );

test( "logout ends only that session", async ( context ) => {
	const dir = await tempDir( context );
	const one = sessionOf( await login( dir, "owner", "password1234" ) );
	const two = sessionOf( await login( dir, "owner", "password1234" ) );
	assert.notEqual( one.token, two.token );
	logout( dir, one.token );
	logout( dir, undefined );
	assert.equal( sessionUser( dir, one.token ), null );
	assert.ok( sessionUser( dir, two.token ) );
} );

test( "a login checking the old password while a reset commits gets no session", async ( context ) => {
	const dir     = await tempDir( context );
	const db      = track( openAccountDb( dir ) );
	const newHash = await hashPassword( "another-password" );
	// login reads the user within one turn of the event loop, so this reset lands while its scrypt runs.
	const limits  = createLoginLimits( { now: () => 1_000_000 } );
	const address = "203.0.113.5";
	for ( let index = 0; index < 4; index++ ) {
		assert.equal( await login( dir, "owner", "wrong-password", address, limits ), null );
	}
	const pending = login( dir, "owner", "password1234", address, limits );
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	db.prepare( "UPDATE users SET password_hash = ? WHERE username = 'owner'" ).run( newHash );
	db.prepare( "DELETE FROM sessions" ).run();
	assert.equal( await pending, null );
	assert.equal( limits.wait( { username: "owner", address } ), 0 );
	assert.equal( await login( dir, "owner", "wrong-password", address, limits ), null );
	assert.equal( limits.wait( { username: "owner", address } ), 60 );
	assert.equal( db.prepare( "SELECT count(*) AS total FROM sessions" ).get()?.total, 0 );
} );

test( "a password reset ends the owner's online sessions and the new password works", async ( context ) => {
	const dir     = await tempDir( context );
	const session = sessionOf( await login( dir, "owner", "password1234" ) );
	const db      = track( openAccountDb( dir ) );
	assert.equal( ( await resetOwnerPassword( db, "owner", "another-password" ) ).ok, true );
	assert.equal( sessionUser( dir, session.token ), null );
	assert.equal( await login( dir, "owner", "password1234" ), null );
	assert.ok( await login( dir, "owner", "another-password" ) );
} );

test( "parallel wrong passwords get 5 checks between them, and the rest wait", async ( context ) => {
	const dir      = await tempDir( context );
	const limits   = createLoginLimits( { now: () => 1_000_000 } );
	const attempts = Array.from( { length: 10 }, () =>
		login( dir, "owner", "wrong-password", "203.0.113.5", limits )
	);
	const results  = await Promise.all( attempts );
	assert.equal( results.filter( ( result ) => result === null ).length, 5 );
	assert.deepEqual( results.slice( 5 ), Array( 5 ).fill( { limited: 60 } ) );
} );

test( "a locked username refuses the right password too, and an unknown name locks the same way", async ( context ) => {
	const dir    = await tempDir( context );
	const limits = createLoginLimits( { now: () => 1_000_000 } );
	for ( const name of [ "owner", "nobody" ] ) {
		for ( let index = 0; index < 5; index++ ) {
			assert.equal( await login( dir, name, "wrong-password", "203.0.113.5", limits ), null );
		}
	}
	assert.deepEqual( await login( dir, " Owner ", "password1234", "203.0.113.5", limits ), { limited: 60 } );
	assert.deepEqual( await login( dir, "nobody", "password1234", "203.0.113.5", limits ), { limited: 60 } );
	assert.equal(
		sessionOf( await login( dir, "owner", "password1234", "198.51.100.7", limits ) ).user.username,
		"owner"
	);
} );

test( "the cache scope stays with an account and changes when it is deleted and created again", async ( context ) => {
	const dir   = await tempDir( context );
	const first = sessionOf( await login( dir, "owner", "password1234" ) ).user.scope;
	assert.equal( sessionOf( await login( dir, "owner", "password1234" ) ).user.scope, first );

	const db     = track( openAccountDb( dir ) );
	db.prepare( "DELETE FROM users" ).run();
	db.prepare(
		"INSERT INTO users ( id, username, password_hash, role, created_at, password_changed_at ) " +
			"VALUES ( 1, 'owner', ?, 'owner', '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z' )"
	).run( await hashPassword( "password1234" ) );
	const second = sessionOf( await login( dir, "owner", "password1234" ) ).user.scope;
	assert.notEqual( second, first );
	assert.equal( second, cacheScope( 1, "2030-01-01T00:00:00.000Z" ) );
} );

test( "database errors neither consume retry slots nor clear real bad passwords", async ( context ) => {
	const dir     = await tempDir( context );
	const badDir  = path.join( dir, "not-a-directory" );
	const limits  = createLoginLimits( { now: () => 1_000_000 } );
	const address = "203.0.113.5";
	const keys    = { username: "owner", address };
	await writeFile( badDir, "test fixture" );
	for ( let index = 0; index < 4; index++ ) {
		assert.equal( await login( dir, "owner", "wrong-password", address, limits ), null );
	}
	for ( let index = 0; index < 6; index++ ) {
		await assert.rejects( login( badDir, "owner", "password1234", address, limits ), { code: "EEXIST" } );
		assert.equal( limits.wait( keys ), 0 );
	}
	assert.equal( await login( dir, "owner", "wrong-password", address, limits ), null );
	assert.deepEqual( await login( dir, "owner", "password1234", address, limits ), { limited: 60 } );
} );
