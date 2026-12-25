import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import {
	lookupUsageFields,
	lookupValueUseCount,
	removeLookupValues,
} from "@/features/dashboard/review/model/reviewMutations";
import {
	emptyState,
	lookupOptions,
	restoreState,
	serializeState,
	tupleKey,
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
const lookupId                   = "lookup-tags";
const [ food, fuel, rent ]       = lookupOptions( { id: lookupId, name: "", values: [ "Food", "Fuel", "Rent" ] } );
const single: ReviewField        = {
	id: "review-single",
	datasetId: dataset.id,
	type: "lookup",
	label: "Single",
	lookupId,
	settings: {
		lookupId,
		enabled: true,
		sourceFieldIds: [ "text" ],
		rules: [ { id: "rule-own", optionId: fuel.id, keywords: [ "petrol" ], match: "contains" } ],
	},
};
const multiple: ReviewField      = {
	id: "review-multiple",
	datasetId: dataset.id,
	type: "multiple",
	label: "Multi",
	lookupId,
};
const state: ReviewState         = {
	...emptyState(),
	lookups: [
		{
			id: lookupId,
			name: "Tags",
			values: [ "Food", "Fuel", "Rent" ],
			rules: [
				{ id: "rule-food", optionId: food.id, keywords: [ "cafe" ], match: "contains" },
				{ id: "rule-rent", optionId: rent.id, keywords: [ "lease" ], match: "contains" },
			],
		},
	],
	fields: [ single, multiple ],
	annotations: {
		[ tupleKey( dataset.id, "r1", single.id ) ]: { status: "manual", value: fuel.id },
		[ tupleKey( dataset.id, "r1", multiple.id ) ]: { status: "manual", value: [ fuel.id, rent.id ] },
		[ tupleKey( dataset.id, "r2", multiple.id ) ]: { status: "manual", value: [ fuel.id ] },
		[ tupleKey( dataset.id, "r3", single.id ) ]: { status: "manual", value: food.id },
	},
};

test( "use count counts each record once across fields", () => {
	assert.equal( lookupValueUseCount( state, lookupId, [ "Fuel" ] ), 2 );
	assert.equal( lookupValueUseCount( state, lookupId, [ "Food", "Fuel" ] ), 3 );
	assert.equal( lookupValueUseCount( state, lookupId, [] ), 0 );
} );

test( "removing a value clears it from records and drops its rules, keeping the rest", () => {
	const next = removeLookupValues( state, lookupId, [ "Fuel" ] );
	assert.deepEqual( next.lookups[ 0 ].values, [ "Food", "Rent" ] );
	assert.deepEqual(
		next.lookups[ 0 ].rules?.map( ( rule ) => rule.id ),
		[ "rule-food", "rule-rent" ]
	);
	assert.deepEqual( next.fields[ 0 ].settings?.rules, [] );
	assert.deepEqual( next.annotations, {
		[ tupleKey( dataset.id, "r1", multiple.id ) ]: { status: "manual", value: [ rent.id ] },
		[ tupleKey( dataset.id, "r3", single.id ) ]: { status: "manual", value: food.id },
	} );
} );

test( "the result still loads, so the saved review document is never rejected", () => {
	const next = removeLookupValues( state, lookupId, [ "Fuel", "Rent" ] );
	assert.deepEqual( restoreState( serializeState( next ), [ dataset ] ).lookups[ 0 ].values, [ "Food" ] );
} );

test( "removing nothing returns the same state", () => {
	assert.equal( removeLookupValues( state, lookupId, [] ), state );
} );

test( "missing datasets still protect their lists and participate in confirmed value removal", () => {
	const hidden   = restoreState( serializeState( state ), [] );
	assert.equal( hidden.fields.length, 0 );
	assert.deepEqual(
		lookupUsageFields( hidden ).map( ( field ) => field.label ),
		[ "Single", "Multi" ]
	);
	assert.equal( lookupValueUseCount( hidden, lookupId, [ "Fuel" ] ), 2 );
	const next     = removeLookupValues( hidden, lookupId, [ "Fuel" ] );
	const restored = restoreState( serializeState( next ), [ dataset ] );
	const expected = removeLookupValues( state, lookupId, [ "Fuel" ] );
	assert.deepEqual( restored.annotations, expected.annotations );
	assert.deepEqual( restored.fields, expected.fields );
	assert.deepEqual( restored.lookups, expected.lookups );
	assert.equal( lookupValueUseCount( hidden, lookupId, [ "Fuel" ] ), 2 );
} );
