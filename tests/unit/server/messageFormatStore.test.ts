import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { testPostgres } from "../../support/testPostgres";
import { addField, addGroup } from "@/lib/messageFormats/changes";
import { EMPTY_FORMATS, type FormatDocument } from "@/lib/messageFormats/document";
import { fileDocuments } from "@/server/fileStore";
import { messageFormatStore } from "@/server/messageFormatStore";
import type { DocumentStorage } from "@/server/documentStore";

const { engine, connection, workspace } = testPostgres();
after( () => engine.close() );

const grouped = addGroup( "g1", "Parcels" )( EMPTY_FORMATS ) as FormatDocument;
const typed   = addField( "points", "number" )( EMPTY_FORMATS ) as FormatDocument;

async function check( storage: DocumentStorage ) {
	assert.deepEqual( await messageFormatStore.read( storage ), { revision: "", value: null } );
	const first   = await messageFormatStore.write( storage, "", grouped );
	assert.ok( first.ok );
	// Two people who started from the same copy: one is refused and gets the newer copy to work from.
	const both    = await Promise.all( [
		messageFormatStore.write( storage, first.revision, typed ),
		messageFormatStore.write( storage, first.revision, EMPTY_FORMATS ),
	] );
	assert.equal( both.filter( ( result ) => result.ok ).length, 1 );
	const refused = both.find( ( result ) => !result.ok )!;
	const stored  = await messageFormatStore.read( storage );
	assert.deepEqual( refused, { ok: false, reason: "conflict", ...stored } );
	assert.deepEqual( await messageFormatStore.write( storage, stored.revision, { version: 1 } ), {
		ok: false,
		reason: "invalid",
	} );
}

test( "formats are kept in a file", async ( context ) => {
	const dir = await mkdtemp( path.join( tmpdir(), "message-formats-" ) );
	context.after( () => rm( dir, { recursive: true, force: true } ) );
	await check( fileDocuments( dir ) );
	assert.ok( ( await readFile( path.join( dir, "message-formats.json" ), "utf8" ) ).startsWith( '{"version":1' ) );
} );

test( "formats are kept in PostgreSQL, and a newer build's copy is left alone", async () => {
	await check( workspace.documents );
	const { rows }     = await connection.query( "SELECT name FROM workspace_documents" );
	assert.deepEqual( rows, [ { name: "message-formats" } ] );
	const { revision } = await messageFormatStore.read( workspace.documents );
	const newer        = JSON.stringify( { version: 2 } );
	assert.ok( await workspace.documents.replace( "message-formats", revision, newer ) );
	const next         = await messageFormatStore.read( workspace.documents );
	assert.deepEqual( await messageFormatStore.write( workspace.documents, next.revision, EMPTY_FORMATS ), {
		ok: false,
		reason: "outdated",
	} );
} );
