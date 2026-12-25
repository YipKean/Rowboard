import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { testPostgres } from "../../support/testPostgres";
import { createDocumentStore } from "@/server/documentStore";
import { mergeSourceFields, sourceFieldStore } from "@/server/sourceFieldStore";
import { workspacePg } from "@/server/workspacePg.mjs";

const { engine, connection, workspace } = testPostgres();
const db                                = workspacePg( connection );
const { documents }                     = workspace;
const store                             = createDocumentStore(
	"notes",
	( raw ) => ( raw === "bad" ? "" : JSON.stringify( raw ) ),
	( current, format ) => format >= ( current as { format?: number } ).format!
);

after( () => engine.close() );
beforeEach( async () => {
	await db.query( "DELETE FROM workspace_documents" );
} );

test( "a document is created once, then replaced only from its current revision", async () => {
	assert.deepEqual( await store.read( documents ), { revision: "", value: null } );
	assert.deepEqual( await store.write( documents, "", "bad" ), { ok: false, reason: "invalid" } );
	const first = await store.write( documents, "", { format: 1, text: "one" } );
	assert.ok( first.ok );
	assert.deepEqual( await store.read( documents ), {
		revision: first.revision,
		value: { format: 1, text: "one" },
	} );
	const next  = await store.write( documents, first.revision, { format: 2 } );
	assert.ok( next.ok );
	for ( const base of [ "", first.revision ] ) {
		assert.deepEqual( await store.write( documents, base, { format: 3 }, 3 ), {
			ok: false,
			reason: "conflict",
			revision: next.revision,
			value: { format: 2 },
		} );
	}
	assert.deepEqual( await store.write( documents, next.revision, { format: 3 }, 1 ), {
		ok: false,
		reason: "outdated",
	} );
} );

test( "of two writers from one revision, one wins and the other is told", async () => {
	for ( const base of [ "", null ] ) {
		const revision = base ?? ( await store.read( documents ) ).revision;
		const results  = await Promise.all(
			[ "a", "b" ].map( ( text ) => store.write( documents, revision, { format: 1, text: `${ base }${ text }` } ) )
		);
		assert.deepEqual( results.map( ( { ok } ) => ok ).sort(), [ false, true ] );
	}
	assert.equal( ( await db.query( "SELECT 1 FROM workspace_documents" ) ).rows.length, 1 );
} );

test( "text that PostgreSQL's own JSON type refuses comes back unchanged", async () => {
	const value = { format: 1, text: 'null \u0000, half a pair \ud83d, 阿, "quotes" \\' };
	assert.ok( ( await store.write( documents, "", value ) ).ok );
	assert.deepEqual( ( await store.read( documents ) ).value, value );
} );

test( "fields found by two browsers at once are both kept", async () => {
	const field   = ( id: string ) => ( { id: `@${ id }`, path: [ id ], label: id, type: "text" as const } );
	const results = await Promise.all(
		[ "a", "b", "c" ].map( ( id ) => mergeSourceFields( documents, "notifications", [ field( id ) ] ) )
	);
	assert.ok( results.every( ( { ok } ) => ok ) );
	const stored  = JSON.stringify( ( await sourceFieldStore.read( documents ) ).value );
	for ( const id of [ "@a", "@b", "@c" ] ) {
		assert.ok( stored.includes( id ) );
	}
} );
