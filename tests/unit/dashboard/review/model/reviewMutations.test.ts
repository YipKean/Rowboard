import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { parseReviewDocument } from "@/lib/review/state";
import type { LookupDefinition, LookupSuggestionRule } from "@/lib/review/types";
import { addLookupKeyword, previewAddLookupKeyword } from "@/features/dashboard/review/model/reviewMutations";
import {
	emptyState,
	hashHex,
	lookupOptions,
	restoreState,
	serializeState,
	type ReviewField,
	type ReviewState,
} from "@/features/dashboard/review/model/reviewState";

const dataset: DatasetDefinition = {
	id: "demo",
	label: "Demo",
	recordId: "id",
	fields: [
		{ id: "id", label: "ID", type: "text" },
		{ id: "text", label: "Text", type: "text" },
	],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};
const lookup: LookupDefinition   = {
	id: "lookup-category",
	name: "Category",
	values: [ "Food", "Fuel", "Travel" ],
	rules: [
		{
			id: "rule-food",
			optionId: lookupOptions( { id: "lookup-category", name: "", values: [ "Food" ] } )[ 0 ].id,
			keywords: [ "cafe" ],
			match: "contains",
		},
	],
};
const options                    = lookupOptions( lookup );
const food                       = options[ 0 ]!;
const fuel                       = options[ 1 ]!;
const travel                     = options[ 2 ]!;

function field( id: string, rulesFrom?: "list" | "field", rules: LookupSuggestionRule[] = [] ): ReviewField {
	return {
		id,
		datasetId: dataset.id,
		label: id,
		type: "lookup",
		lookupId: lookup.id,
		settings: {
			lookupId: lookup.id,
			enabled: true,
			sourceFieldIds: [ "text" ],
			rules,
			...( rulesFrom ? { rulesFrom } : {} ),
		},
	};
}

const shared                 = field( "review-shared", "list" );
const custom                 = field( "review-custom", "field", [
	{ id: `rule-${ fuel.id }`, optionId: fuel.id, keywords: [ "gas" ], match: "contains" },
] );
const plain                  = field( "review-plain" );
const baseState: ReviewState = { ...emptyState(), lookups: [ lookup ], fields: [ shared, custom, plain ] };

test( "Shared fields add to list rules without changing own rules or dismissals; saved state restores", () => {
	const state    = {
		...baseState,
		dismissals: { [ JSON.stringify( [ dataset.id, "r1", shared.id ] ) ]: `match-${ hashHex( "old" ) }` },
	};
	const result   = addLookupKeyword( state, shared, lookup, "Food", "  tealive  " );
	assert.ok( "state" in result );
	assert.notEqual( result.state, state );
	assert.deepEqual( result.state.lookups[ 0 ].rules?.at( -1 )?.keywords, [ "cafe", "tealive" ] );
	assert.equal( result.state.fields[ 1 ], custom );
	assert.deepEqual( result.state.dismissals, state.dismissals );
	const restored = restoreState( serializeState( result.state ), [ dataset ] );
	assert.deepEqual( restored.lookups, result.state.lookups );
	assert.deepEqual( restored.fields, result.state.fields );
	assert.deepEqual( restored.dismissals, result.state.dismissals );
	const parsed   = parseReviewDocument( JSON.parse( serializeState( result.state ) ) );
	assert.deepEqual( parsed.lookups, result.state.lookups );
	assert.deepEqual( parsed.fields, result.state.fields );
	assert.deepEqual( Object.keys( JSON.parse( serializeState( result.state ) ) ).sort(), [
		"annotations",
		"dismissals",
		"fields",
		"lookups",
		"recordStatuses",
		"revision",
		"version",
	] );
} );

test( "Custom and plain fields add rules to the field while preserving their mode", () => {
	for ( const target of [ custom, plain ] ) {
		const result = addLookupKeyword( baseState, target, lookup, "Travel", "bus" );
		assert.ok( "state" in result );
		const saved  = result.state.fields.find( ( item ) => item.id === target.id )!;
		assert.deepEqual( saved.settings?.rules.at( -1 )?.keywords, [ "bus" ] );
		assert.equal( saved.settings?.rulesFrom, target.settings?.rulesFrom );
		assert.equal( result.state.lookups[ 0 ], lookup );
	}
} );

test( "normalized duplicate is a no-op with the same state object", () => {
	const result = addLookupKeyword( baseState, shared, lookup, "Food", "  CAFE! " );
	assert.deepEqual( result, { state: baseState } );
} );

test( "moving a normalized keyword requires approval and removes other owners", () => {
	const conflictingLookup = {
		...lookup,
		rules: [
			{
				id: `rule-${ food.id }`,
				optionId: food.id,
				keywords: [ "green tea", "tea" ],
				match: "contains" as const,
			},
			{
				id: `rule-${ fuel.id }`,
				optionId: fuel.id,
				keywords: [ "GREEN-TEA", "fuel" ],
				match: "contains" as const,
			},
		],
	};
	const state             = { ...baseState, lookups: [ conflictingLookup ] };
	const preview           = previewAddLookupKeyword( state, shared, conflictingLookup, "Travel", "Green tea" );
	assert.ok( !( "error" in preview ) );
	assert.equal( preview.requiresMove, true );
	assert.deepEqual(
		preview.owners.map( ( owner ) => owner.label ),
		[ "Food", "Fuel" ]
	);
	assert.deepEqual( addLookupKeyword( state, shared, conflictingLookup, "Travel", "Green tea" ), {
		error: "keywordOwnedByOtherValue",
	} );
	const moved             = addLookupKeyword( state, shared, conflictingLookup, "Travel", "Green tea", {
		moveExisting: true,
	} );
	assert.ok( "state" in moved );
	assert.deepEqual( moved.state.lookups[ 0 ].rules, [
		{ id: `rule-${ food.id }`, optionId: food.id, keywords: [ "tea" ], match: "contains" },
		{ id: `rule-${ fuel.id }`, optionId: fuel.id, keywords: [ "fuel" ], match: "contains" },
		{ id: `rule-${ travel.id }`, optionId: travel.id, keywords: [ "Green tea" ], match: "contains" },
	] );
} );

test( "an approved move removes other owners but keeps the same-target duplicate", () => {
	const conflictingLookup = {
		...lookup,
		rules: [
			{ id: `rule-${ food.id }`, optionId: food.id, keywords: [ "cafe" ], match: "contains" as const },
			{ id: `rule-${ fuel.id }`, optionId: fuel.id, keywords: [ "CAFE!" ], match: "contains" as const },
			{ id: "empty", optionId: travel.id, keywords: [], match: "contains" as const },
		],
	};
	const state             = { ...baseState, lookups: [ conflictingLookup ] };
	const result            = addLookupKeyword( state, shared, conflictingLookup, "Food", "cafe", { moveExisting: true } );
	assert.ok( "state" in result );
	const rules             = result.state.lookups[ 0 ]!.rules ?? [];
	assert.equal( rules.length, 2 );
	assert.equal( rules[ 1 ], conflictingLookup.rules[ 2 ] );
	assert.deepEqual( rules[ 0 ]?.keywords, [ "cafe" ] );
} );

test( "new rule IDs avoid an unrelated existing ID collision", () => {
	const collisionLookup = {
		...lookup,
		rules: [
			{ id: `rule-${ travel.id }`, optionId: food.id, keywords: [ "coffee" ], match: "contains" as const },
		],
	};
	const state           = { ...baseState, lookups: [ collisionLookup ] };
	const result          = addLookupKeyword( state, shared, collisionLookup, "Travel", "bus" );
	assert.ok( "state" in result );
	assert.equal( result.state.lookups[ 0 ].rules?.at( -1 )?.id, `rule-${ travel.id }-2` );
} );

test( "keyword validation and the per-value limit match the rule editor", () => {
	assert.deepEqual( previewAddLookupKeyword( baseState, shared, lookup, "Food", "  " ), {
		error: "keywordEmpty",
	} );
	assert.deepEqual( previewAddLookupKeyword( baseState, shared, lookup, "Food", "x".repeat( 101 ) ), {
		error: "keywordLong",
	} );
	assert.deepEqual( previewAddLookupKeyword( baseState, shared, lookup, "Food", "!!!" ), {
		error: "keywordNoLettersOrNumbers",
	} );
	const fullLookup = {
		...lookup,
		rules: [
			{
				id: `rule-${ food.id }`,
				optionId: food.id,
				keywords: Array.from( { length: 100 }, ( _, index ) => `term ${ index }` ),
				match: "contains" as const,
			},
		],
	};
	const state      = { ...baseState, lookups: [ fullLookup ] };
	assert.deepEqual( previewAddLookupKeyword( state, shared, fullLookup, "Food", "another" ), {
		error: "keywordLimit",
	} );
} );

test( "disabled and source-less Smart Lookup fields cannot create rules", () => {
	const disabled  = { ...shared, settings: { ...shared.settings!, enabled: false } };
	const noSources = { ...shared, settings: { ...shared.settings!, sourceFieldIds: [] } };
	assert.deepEqual(
		previewAddLookupKeyword(
			{ ...baseState, fields: [ disabled, custom, plain ] },
			disabled,
			lookup,
			"Food",
			"term"
		),
		{ error: "smartLookupDisabled" }
	);
	assert.deepEqual(
		previewAddLookupKeyword(
			{ ...baseState, fields: [ noSources, custom, plain ] },
			noSources,
			lookup,
			"Food",
			"term"
		),
		{ error: "noSourceFields" }
	);
} );

test( "field, mode, list rules, list values, and target changes while open are rejected", () => {
	assert.deepEqual(
		previewAddLookupKeyword( { ...baseState, fields: [ custom ] }, shared, lookup, "Food", "term" ),
		{ error: "staleField" }
	);
	const changedField = { ...shared, settings: { ...shared.settings!, sourceFieldIds: [ "id" ] } };
	assert.deepEqual(
		previewAddLookupKeyword(
			{ ...baseState, fields: [ changedField, custom, plain ] },
			shared,
			lookup,
			"Food",
			"term"
		),
		{ error: "staleField" }
	);
	const changedMode  = { ...shared, settings: { ...shared.settings!, rulesFrom: "field" as const } };
	assert.deepEqual(
		previewAddLookupKeyword(
			{ ...baseState, fields: [ changedMode, custom, plain ] },
			shared,
			lookup,
			"Food",
			"term"
		),
		{ error: "staleField" }
	);
	const currentList  = { ...lookup, rules: [] };
	assert.deepEqual(
		previewAddLookupKeyword( { ...baseState, lookups: [ currentList ] }, shared, lookup, "Food", "term" ),
		{ error: "staleLookup" }
	);
	const removedValue = { ...lookup, values: [ "Fuel", "Travel" ] };
	assert.deepEqual(
		previewAddLookupKeyword( { ...baseState, lookups: [ removedValue ] }, shared, lookup, "Food", "term" ),
		{ error: "staleLookup" }
	);
} );
