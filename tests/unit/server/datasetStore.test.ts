import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { stockSnapshot } from "../../support/importedSnapshots";
import { openWorkspaceDb } from "@/server/workspaceDb.mjs";
import { isDatasetId, listDatasets, readDataset, writeDataset } from "@/server/datasetStore";

async function database( context: TestContext ) {
	const dir = await mkdtemp( path.join( tmpdir(), "datasets-" ) );
	const db  = openWorkspaceDb( dir );
	context.after( async () => {
		db.close();
		await rm( dir, { recursive: true, force: true } );
	} );
	return { dir, db };
}

test( "a dataset is created once, then replaced only from its current revision", async ( context ) => {
	const { db }  = await database( context );
	const created = writeDataset( db, "import-1", "", stockSnapshot() );
	assert.ok( created.ok );
	assert.deepEqual( writeDataset( db, "import-1", "", stockSnapshot() ), {
		ok: false,
		reason: "conflict",
		revision: created.revision,
	} );

	const replaced = writeDataset( db, "import-1", created.revision, stockSnapshot( "import-1", 9 ) );
	assert.ok( replaced.ok );
	assert.notEqual( replaced.revision, created.revision );
	assert.deepEqual( writeDataset( db, "import-1", created.revision, stockSnapshot( "import-1", 5 ) ), {
		ok: false,
		reason: "conflict",
		revision: replaced.revision,
	} );
	assert.deepEqual( listDatasets( db ), [ { id: "import-1", revision: replaced.revision } ] );
	assert.deepEqual( JSON.parse( readDataset( db, "import-1" )!.snapshot ), stockSnapshot( "import-1", 9 ) );
} );

test( "replacing a dataset that does not exist is a conflict with no revision", async ( context ) => {
	const { db } = await database( context );
	assert.deepEqual( writeDataset( db, "import-2", "abc", stockSnapshot( "import-2" ) ), {
		ok: false,
		reason: "conflict",
		revision: "",
	} );
	assert.equal( readDataset( db, "import-2" ), null );
} );

test( "invalid snapshots and mismatched IDs are refused, and only the snapshot keys are kept", async ( context ) => {
	const { db }    = await database( context );
	const snapshot  = stockSnapshot();
	assert.deepEqual( writeDataset( db, "import-9", "", snapshot ), { ok: false, reason: "invalid" } );
	assert.deepEqual( writeDataset( db, "import-1", "", { ...snapshot, records: [] } ), {
		ok: false,
		reason: "invalid",
	} );
	assert.deepEqual( writeDataset( db, "import-1", "", { ...snapshot, version: 2 } ), {
		ok: false,
		reason: "invalid",
	} );
	const duplicate = { ...snapshot, records: [ snapshot.records[ 0 ], snapshot.records[ 0 ] ] };
	assert.deepEqual( writeDataset( db, "import-1", "", duplicate ), { ok: false, reason: "invalid" } );
	assert.ok( writeDataset( db, "import-1", "", { ...snapshot, extra: "x".repeat( 100 ) } ).ok );
	assert.deepEqual( Object.keys( JSON.parse( readDataset( db, "import-1" )!.snapshot ) ), [
		"version",
		"dataset",
		"records",
	] );
} );

test( "dataset IDs are import IDs only", () => {
	assert.ok( isDatasetId( "import-5f0c1e2a-1b2c-4d3e-8f90-123456789abc" ) );
	assert.ok( isDatasetId( "import-12-34-56-78" ) );
	for ( const id of [
		"notifications",
		"import-",
		"import-../x",
		"import-a/b",
		"import-a b",
		5,
		"import-" + "a".repeat( 121 ),
	] ) {
		assert.equal( isDatasetId( id ), false, String( id ) );
	}
} );

test( "a version 1 database gains the later tables and keeps its accounts", async ( context ) => {
	const { dir, db } = await database( context );
	db.prepare(
		"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( 'owner1', 'x', 'owner', 'a', 'a' )"
	).run();
	db.exec( "DROP TABLE source_tokens; DROP TABLE datasets; PRAGMA user_version = 1;" );
	const reopened    = openWorkspaceDb( dir );
	try {
		assert.equal( reopened.prepare( "PRAGMA user_version" ).get()?.user_version, 3 );
		assert.equal( reopened.prepare( "SELECT username FROM users" ).get()?.username, "owner1" );
		assert.deepEqual( listDatasets( reopened ), [] );
		assert.equal( reopened.prepare( "SELECT count(*) AS total FROM source_tokens" ).get()?.total, 0 );
	} finally {
		reopened.close();
	}
} );
