import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultTableForDataset } from "@/lib/dashboard/contracts";
import { isDatasetDefinition, type DatasetDefinition } from "@/lib/datasets/contracts";
import {
	conformRecord,
	discoveredFieldId,
	displayOtherValues,
	discoveredPath,
	effectiveDefinition,
	EMPTY_FIELD_MAPPING,
	flattenLeaves,
	inferFieldType,
	MAX_DISCOVERED_FIELDS,
	MAX_DISCOVERY_DEPTH,
	MAX_FIELD_ID_LENGTH,
	mergeMappings,
	mergeObservations,
	observeRecords,
	OTHER_VALUES_FIELD_ID,
} from "@/lib/datasets/fieldDiscovery";

const base: DatasetDefinition = {
	id: "demo",
	label: "Demo",
	recordId: "id",
	fields: [
		{ id: "id", label: "ID", type: "text" },
		{ id: "a", label: "A", type: "text" },
		{ id: "b", label: "B", type: "text" },
		{ id: "c", label: "C", type: "text" },
		{ id: "d", label: "D", type: "text" },
		{ id: "e", label: "E", type: "text" },
		{ id: "title", label: "Title", type: "text" },
	],
	capabilities: {
		filters: { a: [ "equals" ] },
		sorting: [ "a" ],
		details: true,
		pagination: true,
		refresh: true,
	},
};

const none = () => false;

function mapped( records: Record<string, unknown>[], existing = EMPTY_FIELD_MAPPING ) {
	return mergeObservations( existing, observeRecords( records ), base.fields );
}

test( "ids tell a literal dotted key from a nested path and decode back", () => {
	assert.equal( discoveredFieldId( [ "a.b" ] ), "@a.b" );
	assert.equal( discoveredFieldId( [ "a", "b" ] ), "@a/b" );
	assert.equal( discoveredFieldId( [ "a/b" ] ), "@a%2Fb" );
	assert.deepEqual( discoveredPath( "@a%2Fb" ), [ "a/b" ] );
	assert.deepEqual( discoveredPath( "@a/b" ), [ "a", "b" ] );
	assert.equal( discoveredPath( "amount" ), null );
	assert.equal( discoveredPath( OTHER_VALUES_FIELD_ID ), null );
	assert.equal( discoveredPath( "@%E0%A4%A" ), null );
} );

test( "flattenLeaves walks own keys, keeps arrays whole and drops empty objects", () => {
	const flat = flattenLeaves(
		JSON.parse( '{"a.b":1,"a":{"b":2},"tags":["x"],"empty":{},"n":null,"deep":{"k":true}}' ),
		none
	);
	assert.deepEqual( flat, { "@a.b": 1, "@a/b": 2, "@tags": [ "x" ], "@n": null, "@deep/k": true } );
} );

test( "flattenLeaves is safe for prototype keys", () => {
	const flat = flattenLeaves(
		JSON.parse( '{"__proto__":{"x":1},"constructor":2,"hasOwnProperty":"y"}' ),
		none
	);
	assert.deepEqual( Object.keys( flat ).sort(), [ "@__proto__/x", "@constructor", "@hasOwnProperty" ] );
	assert.equal( Object.getPrototypeOf( flat ), Object.prototype );
} );

test( "flattenLeaves keeps an object whole at the depth cap and honours skip", () => {
	assert.equal( MAX_DISCOVERY_DEPTH, 4 );
	const flat = flattenLeaves(
		{ a: { b: { c: { d: { e: 1 } } } }, s: 1, t: { u: 1 } },
		( path ) => path.join( "." ) === "s" || path.join( "." ) === "t.u"
	);
	assert.deepEqual( flat, { "@a/b/c/d": { e: 1 } } );
} );

test( "a lone empty key never takes the reserved id", () => {
	assert.deepEqual( flattenLeaves( { "": 1, ok: 2 }, none ), { "@ok": 2 } );
} );

test( "inferFieldType never turns strings into numbers or dates", () => {
	assert.deepEqual( inferFieldType( 3 ), { type: "number" } );
	assert.deepEqual( inferFieldType( true ), { type: "boolean" } );
	assert.deepEqual( inferFieldType( "00123" ), { type: "text" } );
	assert.deepEqual( inferFieldType( "2026-01-01" ), { type: "text" } );
	assert.deepEqual( inferFieldType( [] ), { type: "json", detailOnly: true } );
	assert.deepEqual( inferFieldType( { a: 1 } ), { type: "json", detailOnly: true } );
	assert.equal( inferFieldType( null ), null );
	assert.equal( inferFieldType( undefined ), null );
	assert.equal( inferFieldType( Number.NaN ), null );
} );

test( "null first then a number publishes the number", () => {
	const first  = mapped( [ { "@n": null } ] );
	assert.equal( first, EMPTY_FIELD_MAPPING );
	const second = mapped( [ { "@n": null }, { "@n": 4 } ] );
	assert.deepEqual(
		second.fields.map( ( field ) => [ field.id, field.type, field.label ] ),
		[ [ "@n", "number", "N" ] ]
	);
} );

test( "arrays publish as detail-only json", () => {
	const mapping = mapped( [ { "@tags": [ "x" ] } ] );
	assert.equal( mapping.fields[ 0 ].type, "json" );
	assert.equal( mapping.fields[ 0 ].detailOnly, true );
} );

test( "a published type stays and a later mismatch goes to Other source values", () => {
	const mapping    = mapped( [ { "@n": 4 } ] );
	assert.equal( mapped( [ { "@n": "x" } ], mapping ), mapping );
	const definition = effectiveDefinition( base, mapping );
	const conformed  = conformRecord( { id: "1", "@n": "oops", "@a/b": null }, definition );
	assert.equal( conformed[ "@n" ], null );
	assert.deepEqual( conformed[ OTHER_VALUES_FIELD_ID ], { "@n": "oops" } );
} );

test( "other values merge with an existing bucket and survive a __proto__ path", () => {
	const mapping    = mapped( [ { "@__proto__": 1 } ] );
	const definition = effectiveDefinition( base, mapping );
	const conformed  = conformRecord(
		{ id: "1", "@__proto__": "x", [ OTHER_VALUES_FIELD_ID ]: { "@processed/amount": "abc" } },
		definition
	);
	const bucket     = conformed[ OTHER_VALUES_FIELD_ID ] as Record<string, unknown>;
	assert.deepEqual( Object.keys( bucket ), [ "@processed/amount", "@__proto__" ] );
	assert.equal( Object.getPrototypeOf( bucket ), Object.prototype );
} );

test( "unpaired surrogates round-trip without losing sibling fields", () => {
	const key    = String.fromCharCode( 0xd800 );
	const leaves = flattenLeaves( { [ key ]: 1, ok: 2, [ "%j" + key ]: 3 }, none );
	assert.equal( Object.keys( leaves ).length, 3 );
	assert.equal( leaves[ "@ok" ], 2 );
	assert.deepEqual( discoveredPath( discoveredFieldId( [ key ] ) ), [ key ] );
	assert.equal( leaves[ discoveredFieldId( [ key ] ) ], 1 );
} );

test( "raw detail values retain literal and nested path identities", () => {
	const raw     = flattenLeaves( { "a › b": 1, a: { b: 2 } }, none );
	const drift   = flattenLeaves( { "a › b": "first", a: { b: "second" } }, none );
	const row     = conformRecord( drift, effectiveDefinition( base, mapped( [ raw ] ) ) );
	const details = row[ OTHER_VALUES_FIELD_ID ] as Record<string, unknown>;
	assert.deepEqual( Object.keys( details ), Object.keys( raw ) );
	assert.deepEqual( displayOtherValues( details ), { '"a › b"': "first", "a › b": "second" } );
} );

test( "a record that already fits comes back as the same object", () => {
	const mapping = mapped( [ { "@n": 4 } ] );
	const record  = { id: "1", "@n": 5 };
	assert.equal( conformRecord( record, effectiveDefinition( base, mapping ) ), record );
} );

test( "absence on a later page keeps the mapping and returns the same reference", () => {
	const mapping = mapped( [ { "@n": 4 } ] );
	assert.equal( mapped( [ { id: "1" } ], mapping ), mapping );
	assert.equal( mapped( [], mapping ), mapping );
} );

test( "new fields come in sorted order whatever the record order", () => {
	const one = mapped( [ { "@b": 1, "@a": 1 }, { "@c": 1 } ] );
	const two = mapped( [ { "@c": 1 }, { "@a": 1, "@b": 1 } ] );
	assert.deepEqual( one, two );
	assert.deepEqual(
		one.fields.map( ( field ) => field.id ),
		[ "@a", "@b", "@c" ]
	);
} );

test( "labels humanize the last segment of any naming style", () => {
	for ( const key of [ "merchantName", "merchant_name", "merchant-name", "  Merchant   name " ] ) {
		const label = mapped( [ { [ discoveredFieldId( [ key ] ) ]: "x" } ] ).fields[ 0 ].label;
		assert.equal( label, "Merchant name" );
	}
} );

test( "duplicate leaf labels use the qualified path and stay unique", () => {
	const mapping = mapped( [
		{ "@a/ref": "x", "@b/ref": "x", "@processed/title": "x", "@merchantName": 1, "@merchant_name": 1 },
	] );
	const labels  = Object.fromEntries( mapping.fields.map( ( field ) => [ field.id, field.label ] ) );
	assert.equal( labels[ "@a/ref" ], "Ref" );
	assert.equal( labels[ "@b/ref" ], "B › Ref" );
	assert.equal( labels[ "@processed/title" ], "Processed › Title" );
	assert.equal( labels[ "@merchantName" ], "Merchant name" );
	assert.equal( labels[ "@merchant_name" ], "Merchant name (source)" );
	assert.equal( new Set( Object.values( labels ).map( ( label ) => label.toLowerCase() ) ).size, 5 );
} );

test( "a top-level key that clashes with a base label is labelled as a source field", () => {
	assert.equal( mapped( [ { "@title": "x" } ] ).fields[ 0 ].label, "Title (source)" );
	const many = mapped( [ { "@title": "x", "@Title": "x", "@t_i_t_l_e": "x" } ] );
	assert.deepEqual(
		many.fields.map( ( field ) => field.label ),
		[ "Title (source)", "T i t l e", "Title (source) 2" ]
	);
} );

test( "mergeMappings relabels additions that clash with earlier labels", () => {
	const a      = mapped( [ { "@x/ref": "x" } ] );
	const b      = mapped( [ { "@y/ref": 1 } ] );
	const merged = mergeMappings( a, b );
	assert.deepEqual(
		merged.fields.map( ( field ) => [ field.id, field.label, field.type ] ),
		[
			[ "@x/ref", "Ref", "text" ],
			[ "@y/ref", "Y › Ref", "number" ],
		]
	);
} );

test( "the field limit sets limitReached and the overflow lands in Other source values", () => {
	const record: Record<string, unknown> = { id: "1" };
	for ( let index = 0; index < MAX_DISCOVERED_FIELDS + 2; index++ ) {
		record[ `@k${ String( index ).padStart( 3, "0" ) }` ] = index;
	}
	const mapping                         = mapped( [ record ] );
	assert.equal( mapping.fields.length, MAX_DISCOVERED_FIELDS );
	assert.equal( mapping.limitReached, true );
	const conformed                       = conformRecord( record, effectiveDefinition( base, mapping ) );
	const bucket                          = conformed[ OTHER_VALUES_FIELD_ID ] as Record<string, unknown>;
	assert.deepEqual( bucket, {
		[ `@k${ String( MAX_DISCOVERED_FIELDS ).padStart( 3, "0" ) }` ]: MAX_DISCOVERED_FIELDS,
		[ `@k${ String( MAX_DISCOVERED_FIELDS + 1 ).padStart( 3, "0" ) }` ]: MAX_DISCOVERED_FIELDS + 1,
	} );
	assert.equal( mapped( [ record ], mapping ), mapping );
} );

test( "an over-long id is skipped and flagged", () => {
	const id        = "@" + "x".repeat( MAX_FIELD_ID_LENGTH );
	const mapping   = mapped( [ { [ id ]: 1, "@ok": 1 } ] );
	assert.deepEqual(
		mapping.fields.map( ( field ) => field.id ),
		[ "@ok" ]
	);
	assert.equal( mapping.limitReached, true );
	const conformed = conformRecord( { id: "1", [ id ]: 1 }, effectiveDefinition( base, mapping ) );
	assert.equal( id in conformed, false );
	assert.deepEqual( Object.values( conformed[ OTHER_VALUES_FIELD_ID ] as object ), [ 1 ] );
} );

test( "mergeMappings unions by id, keeps the first copy and returns it when nothing is new", () => {
	const a = mapped( [ { "@a": 1 } ] );
	const b = mapped( [ { "@b": "x" } ] );
	const c = mapped( [ { "@a": "x" } ] );
	assert.deepEqual(
		mergeMappings( a, b ).fields.map( ( field ) => field.id ),
		[ "@a", "@b" ]
	);
	assert.equal( mergeMappings( a, c ), a );
	assert.equal( mergeMappings( a, EMPTY_FIELD_MAPPING ), a );
	assert.equal( mergeMappings( a, c ).fields[ 0 ].type, "number" );
} );

test( "the effective definition is valid, keeps base fields first and adds no filters or sorts", () => {
	const mapping    = mapped( [ { "@x": 1, "@tags": [ 1 ] } ] );
	const definition = effectiveDefinition( base, mapping );
	assert.ok( isDatasetDefinition( definition ) );
	assert.deepEqual( definition.fields.slice( 0, base.fields.length ), base.fields );
	assert.deepEqual( definition.fields.map( ( field ) => field.id ).slice( base.fields.length ), [
		"@tags",
		"@x",
		OTHER_VALUES_FIELD_ID,
	] );
	assert.deepEqual( definition.capabilities, base.capabilities );
	const withOnly   = effectiveDefinition( base, EMPTY_FIELD_MAPPING );
	assert.equal( withOnly.fields.at( -1 )?.id, OTHER_VALUES_FIELD_ID );
} );

test( "a new table gets the same default columns with or without discovered fields", () => {
	const plain      = defaultTableForDataset( effectiveDefinition( base, EMPTY_FIELD_MAPPING ), "t" );
	const discovered = defaultTableForDataset(
		effectiveDefinition( base, mapped( [ { "@x": 1, "@y": "z" } ] ) ),
		"t"
	);
	assert.deepEqual( discovered.fields, plain.fields );
	assert.deepEqual( plain.fields, defaultTableForDataset( base, "t" ).fields );
} );
