import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DATABASE_FILE, openWorkspaceDb } from "../../../src/server/workspaceDb.mjs";

const script = fileURLToPath( new URL( "../../../scripts/backupData.mjs", import.meta.url ) );

function run( dataDir, ...args ) {
	const result = spawnSync( process.execPath, [ script, ...args ], {
		encoding: "utf8",
		env: { ...process.env, DATA_DIR: dataDir },
	} );
	return { code: result.status, out: result.stdout + result.stderr };
}

test( "backupData.mjs copies the data folder with writes still in the -wal file", async ( context ) => {
	const root    = await mkdtemp( path.join( tmpdir(), "backup-data-" ) );
	const dataDir = path.join( root, "data" );
	// Held open like the running server, so the row below stays in the -wal file.
	const db      = openWorkspaceDb( dataDir );
	context.after( async () => {
		db.close();
		await rm( root, { recursive: true, force: true } );
	} );
	db.prepare( "INSERT INTO datasets ( id, revision, snapshot, updated_at ) VALUES ( ?, ?, ?, ? )" ).run(
		"import-a",
		"r1",
		"{}",
		"2026-12-22T00:00:00.000Z"
	);
	assert.ok( ( await stat( path.join( dataDir, `${ DATABASE_FILE }-wal` ) ) ).size > 0 );
	await writeFile( path.join( dataDir, "review.json" ), '{"version":1}' );
	await writeFile( path.join( dataDir, "views.json" ), '{"views":[]}' );
	await writeFile( path.join( dataDir, "message-formats.json" ), '{"version":1,"groups":[]}' );
	await writeFile( path.join( dataDir, "review.json.tmp" ), '{"half' );

	const target = path.join( root, "backups", "first" );
	const done   = run( dataDir, target );
	assert.equal( done.code, 0, done.out );
	assert.deepEqual( ( await readdir( target ) ).sort(), [
		"backup.json",
		DATABASE_FILE,
		"message-formats.json",
		"review.json",
		"views.json",
	] );
	assert.equal( await readFile( path.join( target, "review.json" ), "utf8" ), '{"version":1}' );
	const copy   = openWorkspaceDb( target );
	const rows   = copy.prepare( "SELECT id, revision FROM datasets" ).all();
	copy.close();
	assert.deepEqual(
		rows.map( ( row ) => ( { ...row } ) ),
		[ { id: "import-a", revision: "r1" } ]
	);

	const again = run( dataDir, target );
	assert.equal( again.code, 1 );
	assert.match( again.out, /not empty/ );

	const inside = run( dataDir, path.join( dataDir, "backup" ) );
	assert.equal( inside.code, 1 );
	assert.match( inside.out, /outside the data folder/ );

	const missing = run( path.join( root, "nothing" ), path.join( root, "backups", "second" ) );
	assert.equal( missing.code, 1 );
	assert.match( missing.out, /no data folder/ );

	const off = run( "off", path.join( root, "backups", "third" ) );
	assert.equal( off.code, 1 );
	assert.match( off.out, /DATA_DIR is off/ );

	const usage = run( dataDir );
	assert.equal( usage.code, 1 );
	assert.match( usage.out, /Usage/ );
} );

async function fixture( context ) {
	const root = await mkdtemp( path.join( tmpdir(), "backup-data-" ) );
	context.after( () => rm( root, { recursive: true, force: true } ) );
	const data = path.join( root, "data" );
	await mkdir( data );
	return { root, data, backup: path.join( root, "backup" ) };
}

test( "empty sources and failed SQLite snapshots never publish partial backups", async ( context ) => {
	const { root, data, backup } = await fixture( context );
	assert.equal( run( data, backup ).code, 1 );
	await writeFile( path.join( data, "review.json.tmp" ), "{" );
	assert.equal( run( data, backup ).code, 1 );
	await writeFile( path.join( data, "review.json" ), "{}" );
	await writeFile( path.join( data, DATABASE_FILE ), "invalid database" );
	assert.equal( run( data, backup ).code, 1 );
	assert.deepEqual( await readdir( root ), [ "data" ] );
} );

test( "the development CLI uses Next's env files unless DATA_DIR is explicit", async ( context ) => {
	const { root, data, backup } = await fixture( context );
	await mkdir( path.join( root, "actual" ) );
	await writeFile( path.join( root, ".env.local" ), "DATA_DIR=actual" );
	await writeFile( path.join( root, ".env" ), "DATA_DIR=off" );
	await writeFile( path.join( root, "actual", "views.json" ), '{"actual":true}' );
	await writeFile( path.join( data, "views.json" ), '{"stale":true}' );
	const env                    = { ...process.env, NODE_ENV: "development" };
	delete env.DATA_DIR;
	const result                 = spawnSync( process.execPath, [ script, backup ], { cwd: root, env, encoding: "utf8" } );
	assert.equal( result.status, 0, result.stderr );
	assert.equal( await readFile( path.join( backup, "views.json" ), "utf8" ), '{"actual":true}' );
	const off                    = spawnSync( process.execPath, [ script, "other" ], {
		cwd: root,
		env: { ...env, DATA_DIR: "off" },
		encoding: "utf8",
	} );
	assert.match( off.stderr, /DATA_DIR is off/ );
} );

test( "restore verifies the staged files before replacement and never revives a session", async ( context ) => {
	const { data, backup } = await fixture( context );
	const db               = openWorkspaceDb( data );
	db.exec( "INSERT INTO users VALUES (1, 'fixture', 'placeholder', 'owner', 'a', 'a')" );
	db.exec( "INSERT INTO sessions VALUES ('fixture', 1, 'a', '2099')" );
	db.exec( "INSERT INTO source_tokens VALUES ('fixture', 'shop', x'00')" );
	db.close();
	const review           = path.join( data, "review.json" );
	await writeFile( review, '{"old":true}' );
	const saved            = run( data, backup );
	assert.equal( saved.code, 0, saved.out );

	const newer    = openWorkspaceDb( data );
	newer.exec( "DELETE FROM sessions; UPDATE users SET username = 'newer'" );
	newer.close();
	await writeFile( review, '{"new":true}' );
	await writeFile( path.join( data, "views.json" ), "{}" );
	await writeFile( path.join( data, DATABASE_FILE + "-wal" ), "stale" );
	const original = await readFile( path.join( data, DATABASE_FILE ) );
	assert.equal( run( data, "--restore", backup + "-typo" ).code, 1 );
	const copy     = path.join( backup, "review.json" );
	await rm( copy );
	assert.equal( run( data, "--restore", backup ).code, 1 );
	await writeFile( copy, '{"other":true}' );
	assert.match( run( data, "--restore", backup ).out, /checksum mismatch/ );
	assert.deepEqual( await readFile( path.join( data, DATABASE_FILE ) ), original );
	assert.equal( await readFile( review, "utf8" ), '{"new":true}' );

	await writeFile( copy, '{"old":true}' );
	const restored = run( data, "--restore", backup );
	assert.equal( restored.code, 0, restored.out );
	const entries  = await readdir( data );
	const rollback = entries.find( ( name ) => name.startsWith( ".rollback-" ) );
	assert.ok( rollback );
	assert.deepEqual( await readFile( path.join( data, rollback, DATABASE_FILE ) ), original );
	assert.equal( await readFile( path.join( data, rollback, "review.json" ), "utf8" ), '{"new":true}' );
	assert.equal( entries.includes( DATABASE_FILE + "-wal" ), false );
	assert.equal( entries.includes( "views.json" ), false );
	assert.equal( await readFile( review, "utf8" ), '{"old":true}' );
	const current  = openWorkspaceDb( data );
	assert.equal( current.prepare( "SELECT username FROM users" ).get().username, "fixture" );
	assert.equal( current.prepare( "SELECT count(*) AS total FROM sessions" ).get().total, 0 );
	assert.equal( current.prepare( "SELECT count(*) AS total FROM source_tokens" ).get().total, 0 );
	current.close();
} );

test( "JSON-only restore refuses to replace an existing workspace database", async ( context ) => {
	const { root, data, backup } = await fixture( context );
	const source                 = path.join( root, "pre-owner" );
	await mkdir( source );
	await writeFile( path.join( source, "views.json" ), '{"synthetic":"pre-owner"}' );
	await writeFile( path.join( source, "review.json" ), '{"synthetic":true}' );
	const saved                  = run( source, backup );
	assert.equal( saved.code, 0, saved.out );
	assert.equal( ( await readdir( backup ) ).includes( DATABASE_FILE ), false );

	const db     = openWorkspaceDb( data );
	db.exec( "INSERT INTO users VALUES (1, 'fixture-owner', 'placeholder', 'owner', 'a', 'a')" );
	db.close();
	const before = await readFile( path.join( data, DATABASE_FILE ) );
	await writeFile( path.join( data, "views.json" ), '{"synthetic":"current"}' );

	const rejected = run( data, "--restore", backup );
	assert.equal( rejected.code, 1 );
	assert.match( rejected.out, /Cannot replace an existing database with a JSON-only backup/ );
	assert.deepEqual( await readFile( path.join( data, DATABASE_FILE ) ), before );
	assert.equal( await readFile( path.join( data, "views.json" ), "utf8" ), '{"synthetic":"current"}' );
} );
