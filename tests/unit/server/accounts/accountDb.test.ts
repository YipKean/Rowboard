import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	checkPassword,
	checkUsername,
	createOwner,
	hashPassword,
	openAccountDb,
	resetOwnerPassword,
	verifyPassword,
} from "@/server/accounts/accountDb.mjs";

async function tempDb( context: { after( fn: () => Promise<void> ): void } ) {
	const dir = await mkdtemp( path.join( tmpdir(), "accounts-" ) );
	const db  = openAccountDb( dir );
	context.after( async () => {
		db.close();
		await rm( dir, { recursive: true, force: true } );
	} );
	return db;
}

test( "usernames are trimmed, lowercased and limited", () => {
	assert.deepEqual( checkUsername( "  Alice.B  " ), { ok: true, username: "alice.b" } );
	assert.equal( checkUsername( "ab" ).ok, false );
	assert.equal( checkUsername( "a".repeat( 65 ) ).ok, false );
	assert.equal( checkUsername( "a".repeat( 64 ) ).ok, true );
	assert.equal( checkUsername( "-alice" ).ok, false );
	assert.equal( checkUsername( "al ice" ).ok, false );
	assert.equal( checkUsername( undefined ).ok, false );
} );

test( "passwords are 10 to 1024 characters", () => {
	assert.equal( checkPassword( "123456789" ).ok, false );
	assert.equal( checkPassword( "1234567890" ).ok, true );
	assert.equal( checkPassword( "x".repeat( 1024 ) ).ok, true );
	assert.equal( checkPassword( "x".repeat( 1025 ) ).ok, false );
	assert.equal( checkPassword( 1234567890 ).ok, false );
} );

test( "a hash verifies the right password only and carries its parameters", async () => {
	const hash = await hashPassword( "correct horse" );
	assert.match( hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/ );
	assert.equal( await verifyPassword( "correct horse", hash ), true );
	assert.equal( await verifyPassword( "correct horsf", hash ), false );
	assert.notEqual( hash, await hashPassword( "correct horse" ) );
} );

test( "a malformed stored hash verifies false", async () => {
	const [ , , , , salt, key ] = ( await hashPassword( "correct horse" ) ).split( "$" );
	const saltBytes             = Buffer.from( salt, "base64" );
	const keyBytes              = Buffer.from( key, "base64" );
	for ( const stored of [
		// A truncated key would otherwise accept about one wrong password in 256.
		`scrypt$16384$8$1$${ salt }$${ keyBytes.subarray( 0, 1 ).toString( "base64" ) }`,
		`scrypt$16384$8$1$${ saltBytes.subarray( 0, 8 ).toString( "base64" ) }$${ key }`,
		`scrypt$${ 2 ** 18 }$8$1$${ salt }$${ key }`,
		`scrypt$8192$8$1$${ salt }$${ key }`,
		`scrypt$16384$64$1$${ salt }$${ key }`,
		`scrypt$16384$8$4$${ salt }$${ key }`,
		"",
		"nope",
		"scrypt$1$2",
		"bcrypt$16384$8$1$AA==$AA==",
		"scrypt$x$8$1$AA==$AA==",
		"scrypt$3$8$1$AA==$AA==",
		"scrypt$16384$8$1$$",
	] ) {
		assert.equal( await verifyPassword( "correct horse", stored ), false, stored );
	}
} );

test( "createOwner refuses a second owner, a taken name and invalid input", async ( context ) => {
	const db    = await tempDb( context );
	assert.deepEqual( await createOwner( db, " Owner ", "password1234" ), { ok: true, username: "owner" } );
	assert.equal( ( await createOwner( db, "someone", "password1234" ) ).ok, false );
	assert.equal( ( await createOwner( db, "owner", "password1234" ) ).ok, false );
	const other = await tempDb( context );
	assert.equal( ( await createOwner( other, "x", "password1234" ) ).ok, false );
	assert.equal( ( await createOwner( other, "owner", "short" ) ).ok, false );
	assert.equal( other.prepare( "SELECT count(*) AS total FROM users" ).get()?.total, 0 );
} );

test( "two createOwner runs at once on separate connections create one owner", async ( context ) => {
	const dir               = await mkdtemp( path.join( tmpdir(), "accounts-" ) );
	const db                = openAccountDb( dir );
	const other             = openAccountDb( dir );
	context.after( async () => {
		db.close();
		other.close();
		await rm( dir, { recursive: true, force: true } );
	} );
	const [ first, second ] = await Promise.all( [
		createOwner( db, "first", "password1234" ),
		createOwner( other, "second", "password1234" ),
	] );
	assert.deepEqual( [ first.ok, second.ok ].sort(), [ false, true ] );
	assert.equal( db.prepare( "SELECT count(*) AS total FROM users WHERE role = 'owner'" ).get()?.total, 1 );
} );

test( "createOwner refuses a taken name held by a non-owner", async ( context ) => {
	const db     = await tempDb( context );
	db.prepare(
		"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( 'eddy', 'x', 'editor', 'a', 'a' )"
	).run();
	const result = await createOwner( db, "eddy", "password1234" );
	assert.deepEqual( result, { ok: false, reason: "That username is taken." } );
} );

test( "resetOwnerPassword changes the hash and deletes that owner's sessions only", async ( context ) => {
	const db     = await tempDb( context );
	await createOwner( db, "owner", "password1234" );
	db.prepare(
		"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( 'eddy', 'x', 'editor', 'a', 'a' )"
	).run();
	const insert = db.prepare(
		"INSERT INTO sessions ( token_hash, user_id, created_at, expires_at ) VALUES ( ?, ?, 'a', '9999' )"
	);
	insert.run( "owner-session", 1 );
	insert.run( "editor-session", 2 );
	const before = db.prepare( "SELECT password_hash FROM users WHERE id = 1" ).get()?.password_hash as string;

	assert.deepEqual( await resetOwnerPassword( db, "OWNER", "another-password" ), {
		ok: true,
		username: "owner",
	} );
	const after = db.prepare( "SELECT password_hash FROM users WHERE id = 1" ).get()?.password_hash as string;
	assert.notEqual( after, before );
	assert.equal( await verifyPassword( "another-password", after ), true );
	assert.deepEqual(
		db
			.prepare( "SELECT token_hash FROM sessions" )
			.all()
			.map( ( row ) => row.token_hash ),
		[ "editor-session" ]
	);
} );

test( "resetOwnerPassword refuses unknown names, non-owners and weak passwords", async ( context ) => {
	const db = await tempDb( context );
	await createOwner( db, "owner", "password1234" );
	db.prepare(
		"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( 'eddy', 'x', 'editor', 'a', 'a' )"
	).run();
	assert.equal( ( await resetOwnerPassword( db, "eddy", "another-password" ) ).ok, false );
	assert.equal( ( await resetOwnerPassword( db, "nobody", "another-password" ) ).ok, false );
	assert.equal( ( await resetOwnerPassword( db, "owner", "short" ) ).ok, false );
	assert.equal( db.prepare( "SELECT password_hash FROM users WHERE id = 2" ).get()?.password_hash, "x" );
} );

test( "the schema migrates once and rejects an unknown role", async ( context ) => {
	const dir = await mkdtemp( path.join( tmpdir(), "accounts-" ) );
	openAccountDb( dir ).close();
	const db  = openAccountDb( dir );
	context.after( async () => {
		db.close();
		await rm( dir, { recursive: true, force: true } );
	} );
	assert.equal( db.prepare( "PRAGMA user_version" ).get()?.user_version, 3 );
	assert.throws( () =>
		db
			.prepare(
				"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( 'a', 'x', 'admin', 'a', 'a' )"
			)
			.run()
	);
} );
