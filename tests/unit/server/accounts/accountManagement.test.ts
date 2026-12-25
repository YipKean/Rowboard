import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import {
	createAccount,
	createOwner,
	listAccounts,
	openAccountDb,
	removeAccount,
	resetAccountPassword,
	setAccountRole,
	verifyPassword,
} from "@/server/accounts/accountDb.mjs";

const password = "password1234";

async function tempDb( context: { after( fn: () => Promise<void> ): void } ) {
	const dir = await mkdtemp( path.join( tmpdir(), "manage-" ) );
	const db  = openAccountDb( dir );
	context.after( async () => {
		db.close();
		await rm( dir, { recursive: true, force: true } );
	} );
	await createOwner( db, "owner1", password );
	return db;
}

function createdAt( db: DatabaseSync, username: unknown ) {
	return listAccounts( db ).find( ( account ) => account.username === username )?.createdAt ?? "missing";
}

function userId( db: DatabaseSync, username: string ) {
	return ( db.prepare( "SELECT id FROM users WHERE username = ?" ).get( username ) as { id: number } ).id;
}

function addSession( db: DatabaseSync, userId: number, tokenHash: string ) {
	db.prepare(
		"INSERT INTO sessions ( token_hash, user_id, created_at, expires_at ) VALUES ( ?, ?, ?, ? )"
	).run( tokenHash, userId, new Date().toISOString(), new Date( Date.now() + 60_000 ).toISOString() );
}

function sessionCount( db: DatabaseSync, userId: number ) {
	return (
		db.prepare( "SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?" ).get( userId ) as {
			count: number;
		}
	).count;
}

function passwordHash( db: DatabaseSync, id: number ) {
	return ( db.prepare( "SELECT password_hash FROM users WHERE id = ?" ).get( id ) as { password_hash: string } )
		.password_hash;
}

test( "createAccount adds editors and viewers, listed oldest first without password hashes", async ( context ) => {
	const db     = await tempDb( context );
	const editor = await createAccount( db, "  Editor.Two ", password, "editor" );
	const viewer = await createAccount( db, "viewer2", password, "viewer" );
	assert.equal( editor.ok && editor.account.username, "editor.two" );
	assert.equal( viewer.ok && viewer.account.role, "viewer" );
	const listed = listAccounts( db );
	assert.deepEqual(
		listed.map( ( { username, role } ) => [ username, role ] ),
		[
			[ "owner1", "owner" ],
			[ "editor.two", "editor" ],
			[ "viewer2", "viewer" ],
		]
	);
	assert.deepEqual( Object.keys( listed[ 1 ] ).sort(), [ "createdAt", "role", "username" ] );
	assert.equal( await verifyPassword( password, passwordHash( db, userId( db, "editor.two" ) ) ), true );
} );

test( "createAccount refuses the owner role, bad input and a taken name, with an error code", async ( context ) => {
	const db      = await tempDb( context );
	const refusal = async ( ...args: [unknown, unknown, unknown] ) => {
		const result = await createAccount( db, ...args );
		return result.ok ? "created" : result.error;
	};
	assert.equal( await refusal( "second", password, "owner" ), "role" );
	assert.equal( await refusal( "second", password, "admin" ), "role" );
	assert.equal( await refusal( "second", password, undefined ), "role" );
	assert.equal( await refusal( "ab", password, "editor" ), "username" );
	assert.equal( await refusal( "second", "short", "editor" ), "password" );
	assert.equal( await refusal( "second", 1234567890, "editor" ), "password" );
	assert.equal( await refusal( "OWNER1", password, "editor" ), "taken" );
	assert.equal( listAccounts( db ).length, 1 );
} );

test( "setAccountRole switches between editor and viewer and never touches the owner", async ( context ) => {
	const db = await tempDb( context );
	await createAccount( db, "editor2", password, "editor" );
	assert.deepEqual( setAccountRole( db, "editor2", "viewer", createdAt( db, "editor2" ) ), { ok: true } );
	assert.equal( listAccounts( db )[ 1 ].role, "viewer" );
	assert.deepEqual( setAccountRole( db, "Editor2", "editor", createdAt( db, "editor2" ) ), { ok: true } );
	assert.equal( listAccounts( db )[ 1 ].role, "editor" );

	const refused = ( username: unknown, role: unknown ) => {
		const result = setAccountRole( db, username, role, createdAt( db, username ) );
		return result.ok ? "changed" : result.error;
	};
	assert.equal( refused( "owner1", "viewer" ), "missing" );
	assert.equal( refused( "editor2", "owner" ), "role" );
	assert.equal( refused( "nobody", "viewer" ), "missing" );
	for ( const bad of [ "", "..", 5, null, undefined ] ) {
		assert.equal( refused( bad, "viewer" ), "missing" );
	}
	assert.equal( listAccounts( db )[ 0 ].role, "owner" );
} );

test( "resetAccountPassword sets the new hash and ends only that account's sessions", async ( context ) => {
	const db    = await tempDb( context );
	await createAccount( db, "editor2", password, "editor" );
	const id    = userId( db, "editor2" );
	const owner = userId( db, "owner1" );
	addSession( db, id, "a" );
	addSession( db, id, "b" );
	addSession( db, owner, "c" );

	assert.deepEqual( await resetAccountPassword( db, "editor2", "new-password-99", createdAt( db, "editor2" ) ), {
		ok: true,
	} );
	assert.equal( await verifyPassword( "new-password-99", passwordHash( db, id ) ), true );
	assert.equal( await verifyPassword( password, passwordHash( db, id ) ), false );
	assert.equal( sessionCount( db, id ), 0 );
	assert.equal( sessionCount( db, owner ), 1 );
} );

test( "resetAccountPassword refuses the owner, unknown names and weak passwords", async ( context ) => {
	const db     = await tempDb( context );
	const owner  = userId( db, "owner1" );
	const before = passwordHash( db, owner );
	addSession( db, owner, "c" );
	await createAccount( db, "viewer2", password, "viewer" );
	const code   = async ( username: unknown, next: unknown ) => {
		const result = await resetAccountPassword( db, username, next, createdAt( db, username ) );
		return result.ok ? "reset" : result.error;
	};
	assert.equal( await code( "owner1", "new-password-99" ), "missing" );
	assert.equal( await code( "nobody", "new-password-99" ), "missing" );
	assert.equal( await code( "", "new-password-99" ), "missing" );
	assert.equal( await code( "viewer2", "short" ), "password" );
	assert.equal( passwordHash( db, owner ), before );
	assert.equal( sessionCount( db, owner ), 1 );
} );

test( "removeAccount deletes an editor or viewer with their sessions, never the owner", async ( context ) => {
	const db = await tempDb( context );
	await createAccount( db, "viewer2", password, "viewer" );
	const id = userId( db, "viewer2" );
	addSession( db, id, "a" );

	const removed = removeAccount( db, "owner1", createdAt( db, "owner1" ) );
	assert.equal( removed.ok ? "removed" : removed.error, "missing" );
	assert.deepEqual( removeAccount( db, "viewer2", createdAt( db, "viewer2" ) ), { ok: true } );
	assert.equal( sessionCount( db, id ), 0 );
	assert.deepEqual(
		listAccounts( db ).map( ( account ) => account.username ),
		[ "owner1" ]
	);
} );

test( "a stale remove after the newest account was replaced does not reach the new account", async ( context ) => {
	const db       = await tempDb( context );
	await createAccount( db, "editor2", password, "editor" );
	const first    = userId( db, "editor2" );
	const original = createdAt( db, "editor2" );
	assert.deepEqual( removeAccount( db, "editor2", original ), { ok: true } );
	await createAccount( db, "viewer3", password, "viewer" );
	// Without AUTOINCREMENT the new account takes the removed one's id, so ids cannot name accounts.
	assert.equal( userId( db, "viewer3" ), first );

	const stale = removeAccount( db, "editor2", original );
	assert.equal( stale.ok ? "removed" : stale.error, "missing" );
	assert.deepEqual(
		listAccounts( db ).map( ( account ) => account.username ),
		[ "owner1", "viewer3" ]
	);
} );

test( "a reused username rejects every change from the original account list", async ( context ) => {
	const db       = await tempDb( context );
	await createAccount( db, "member", password, "editor" );
	const original = createdAt( db, "member" );
	assert.ok( removeAccount( db, "member", original ).ok );
	await createAccount( db, "member", password, "viewer" );
	const id       = userId( db, "member" );
	const hash     = passwordHash( db, id );
	addSession( db, id, "replacement" );
	for ( const result of [
		setAccountRole( db, "member", "editor", original ),
		await resetAccountPassword( db, "member", "different-password", original ),
		removeAccount( db, "member", original ),
	] ) {
		assert.equal( !result.ok && result.error, "missing" );
	}
	assert.equal( listAccounts( db )[ 1 ].role, "viewer" );
	assert.equal( passwordHash( db, id ), hash );
	assert.equal( sessionCount( db, id ), 1 );
} );
