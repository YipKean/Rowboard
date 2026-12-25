import assert from "node:assert/strict";
import { test } from "node:test";
import { discoveredFieldId, type DiscoveredField, type FieldMapping } from "@/lib/datasets/fieldDiscovery";
import { documentFromMappings } from "@/lib/datasets/fieldMappingDocument";
import {
	adoptDocument,
	clearSent,
	missingFromDocument,
	observeInto,
	queueFields,
	type MappingMap,
} from "@/features/sources/sourceFieldSync";

function field( key: string, type: DiscoveredField["type"] = "text" ): DiscoveredField {
	return { id: discoveredFieldId( [ key ] ), path: [ key ], label: key, type };
}

const mapping = ( ...fields: DiscoveredField[] ): FieldMapping => ( { fields } );

test( "observing nothing new returns the same map and adds nothing", () => {
	const current: MappingMap = new Map( [ [ "d", mapping( field( "a" ) ) ] ] );
	const change              = observeInto( current, "d", [ { id: "1", "@a": "x" } ], [] );
	assert.equal( change.mappings, current );
	assert.deepEqual( change.added, [] );
} );

test( "observing a new path returns the new fields to publish", () => {
	const current: MappingMap = new Map( [ [ "d", mapping( field( "a" ) ) ] ] );
	const change              = observeInto( current, "d", [ { id: "1", "@b": 2 } ], [] );
	assert.deepEqual(
		change.added.map( ( item ) => [ item.id, item.type ] ),
		[ [ "@b", "number" ] ]
	);
	assert.equal( current.get( "d" )!.fields.length, 1 );
} );

test( "adopting a document puts the server copy first, keeps local extras and reports what the server lacks", () => {
	const local: MappingMap = new Map( [ [ "d", mapping( field( "b" ), field( "a", "number" ) ) ] ] );
	const document          = documentFromMappings( new Map( [ [ "d", mapping( field( "a" ), field( "c" ) ) ] ] ) );
	const adopted           = adoptDocument( local, document );
	assert.deepEqual(
		adopted.get( "d" )!.fields.map( ( item ) => [ item.id, item.type ] ),
		[
			[ "@a", "text" ],
			[ "@c", "text" ],
			[ "@b", "text" ],
		]
	);
	assert.deepEqual(
		missingFromDocument( adopted, document )
			.get( "d" )
			?.map( ( item ) => item.id ),
		[ "@b" ]
	);
} );

test( "adopting a document that adds nothing returns the same map", () => {
	const local: MappingMap = new Map( [ [ "d", mapping( field( "a" ) ) ] ] );
	assert.equal( adoptDocument( local, documentFromMappings( local ) ), local );
	assert.equal( adoptDocument( local, null ), local );
	assert.equal( missingFromDocument( local, documentFromMappings( local ) ).size, 0 );
} );

test( "the post queue merges by id and clears what was sent", () => {
	let pending = queueFields( new Map(), "d", [ field( "a" ), field( "b" ) ] );
	pending     = queueFields( pending, "d", [ field( "b" ), field( "c" ) ] );
	assert.deepEqual(
		pending.get( "d" )?.map( ( item ) => item.id ),
		[ "@a", "@b", "@c" ]
	);
	assert.equal( queueFields( pending, "d", [] ), pending );
	pending     = clearSent( pending, "d", [ field( "a" ), field( "b" ) ] );
	assert.deepEqual(
		pending.get( "d" )?.map( ( item ) => item.id ),
		[ "@c" ]
	);
	assert.equal( clearSent( pending, "d", [ field( "c" ) ] ).size, 0 );
} );
