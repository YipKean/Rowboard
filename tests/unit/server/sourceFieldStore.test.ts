import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	discoveredFieldId,
	MAX_DISCOVERED_FIELDS,
	type DiscoveredField,
} from "@/lib/datasets/fieldDiscovery";
import { parseFieldMappingDocument, parseMappingFields } from "@/lib/datasets/fieldMappingDocument";
import { fileDocuments } from "@/server/fileStore";
import { mergeSourceFields, sourceFieldStore } from "@/server/sourceFieldStore";

function field( key: string, type: DiscoveredField["type"] = "text", label = key ): DiscoveredField {
	return { id: discoveredFieldId( [ key ] ), path: [ key ], label, type };
}

async function tempDir( context: { after( fn: () => Promise<void> ): void } ) {
	const dir = await mkdtemp( path.join( tmpdir(), "source-fields-" ) );
	context.after( () => rm( dir, { recursive: true, force: true } ) );
	return dir;
}

function idsIn( value: unknown, datasetId: string ) {
	return parseFieldMappingDocument( value )?.datasets[ datasetId ].fields.map( ( item ) => item.id );
}

test( "disjoint merges keep both and a repeated merge writes nothing", async ( context ) => {
	const dir    = await tempDir( context );
	const first  = await mergeSourceFields( fileDocuments( dir ), "notifications", [ field( "a" ) ] );
	assert.ok( first.ok );
	const second = await mergeSourceFields( fileDocuments( dir ), "notifications", [ field( "b" ) ] );
	assert.ok( second.ok );
	assert.deepEqual( idsIn( second.value, "notifications" ), [ "@a", "@b" ] );

	const file   = path.join( dir, "source-fields.json" );
	const before = await stat( file );
	const again  = await mergeSourceFields( fileDocuments( dir ), "notifications", [ field( "b" ), field( "a" ) ] );
	assert.ok( again.ok );
	assert.equal( again.revision, second.revision );
	assert.equal( ( await stat( file ) ).mtimeMs, before.mtimeMs );
} );

test( "the stored entry wins on a shared id", async ( context ) => {
	const dir        = await tempDir( context );
	await mergeSourceFields( fileDocuments( dir ), "notifications", [ field( "a", "number", "First" ) ] );
	const result     = await mergeSourceFields( fileDocuments( dir ), "notifications", [
		field( "a", "text", "Second" ),
	] );
	assert.ok( result.ok );
	const [ stored ] = parseFieldMappingDocument( result.value )!.datasets.notifications.fields;
	assert.deepEqual( [ stored.type, stored.label ], [ "number", "First" ] );
} );

test( "concurrent merges with different fields all survive", async ( context ) => {
	const dir       = await tempDir( context );
	const all       = await Promise.all(
		[ "a", "b", "c" ].map( ( key ) => mergeSourceFields( fileDocuments( dir ), "notifications", [ field( key ) ] ) )
	);
	assert.ok( all.every( ( result ) => result.ok ) );
	const { value } = await sourceFieldStore.read( fileDocuments( dir ) );
	assert.deepEqual( idsIn( value, "notifications" )?.sort(), [ "@a", "@b", "@c" ] );
	assert.equal(
		( await readFile( path.join( dir, "source-fields.json" ), "utf8" ) ).includes( "limitReached" ),
		false
	);
} );

test( "invalid shapes are refused", () => {
	const good  = field( "a" );
	assert.ok( parseMappingFields( [ good ] ) );
	assert.equal( parseMappingFields( [ { ...good, id: "@other" } ] ), null );
	assert.equal( parseMappingFields( [ { ...good, extra: 1 } ] ), null );
	assert.equal( parseMappingFields( [ { ...good, detailOnly: false } ] ), null );
	assert.equal( parseMappingFields( [ { ...good, type: "date2" } ] ), null );
	assert.equal( parseMappingFields( [ good, good ] ), null );
	assert.equal( parseMappingFields( [ { ...good, path: [], id: "@" } ] ), null );
	const many  = Array.from( { length: MAX_DISCOVERED_FIELDS + 1 }, ( _, index ) => field( `k${ index }` ) );
	assert.equal( parseMappingFields( many ), null );
	const entry = { fields: [ good ] };
	assert.ok( parseFieldMappingDocument( { version: 1, datasets: { notifications: entry } } ) );
	assert.equal(
		parseFieldMappingDocument( { version: 1, datasets: JSON.parse( '{"__proto__":{"fields":[]}}' ) } ),
		null
	);
	assert.equal(
		parseFieldMappingDocument( { version: 1, datasets: { notifications: entry }, extra: 1 } ),
		null
	);
	assert.equal(
		parseFieldMappingDocument( { version: 1, datasets: { notifications: { ...entry, x: 1 } } } ),
		null
	);
	assert.equal( parseFieldMappingDocument( { version: 2, datasets: {} } ), null );
} );

test( "more than 20 datasets are refused", async ( context ) => {
	const dir = await tempDir( context );
	for ( let index = 0; index < 20; index++ ) {
		assert.ok( ( await mergeSourceFields( fileDocuments( dir ), `d${ index }`, [ field( "a" ) ] ) ).ok );
	}
	assert.deepEqual( await mergeSourceFields( fileDocuments( dir ), "d20", [ field( "a" ) ] ), {
		ok: false,
		reason: "invalid",
	} );
} );
