import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { LookupSuggestionRule } from "@/lib/review/types";
import { defaultLookupSettings } from "@/features/dashboard/review/model/fieldDraft";
import { addAndAssignLookupOption } from "@/features/dashboard/review/model/reviewMutations";
import {
	emptyState,
	lookupOptions,
	resolveReview,
	restoreState,
	serializeState,
	tupleKey,
	validateField,
	validateLookupList,
	type ReviewField,
	type ReviewState,
} from "@/features/dashboard/review/model/reviewState";

const dataset: DatasetDefinition        = {
	id: "demo",
	label: "Demo",
	recordId: "id",
	fields: [
		{ id: "id", label: "ID", type: "text" },
		{ id: "text", label: "Text", type: "text" },
	],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};
const values                            = [ "Food", "Fuel" ];
const [ food, fuel ]                    = lookupOptions( { id: "lookup-category", name: "", values } );
const listRules: LookupSuggestionRule[] = [
	{ id: `rule-${ food.id }`, optionId: food.id, keywords: [ "cafe" ], match: "contains" },
];
const lookup                            = { id: "lookup-category", name: "Category", values, rules: listRules };

function lookupField( id: string, settings: Partial<NonNullable<ReviewField["settings"]>> ): ReviewField {
	return {
		id,
		datasetId: dataset.id,
		type: "lookup",
		label: id,
		lookupId: lookup.id,
		settings: { lookupId: lookup.id, enabled: true, sourceFieldIds: [ "text" ], rules: [], ...settings },
	};
}

const shared             = lookupField( "review-shared", { rulesFrom: "list" } );
const custom             = lookupField( "review-custom", {
	rules: [ { id: `rule-${ fuel.id }`, optionId: fuel.id, keywords: [ "cafe" ], match: "contains" } ],
} );
const state: ReviewState = { ...emptyState(), lookups: [ lookup ], fields: [ shared, custom ] };
const record             = { id: "r1", text: "Corner Cafe" };

test( "list rules and a field's rulesFrom survive saving and loading", () => {
	const restored = restoreState( serializeState( state ), [ dataset ] );
	assert.deepEqual( restored.lookups, [ lookup ] );
	assert.equal( restored.fields[ 0 ].settings?.rulesFrom, "list" );
	assert.equal( restored.fields[ 1 ].settings?.rulesFrom, undefined );
} );

test( "a list without rules is saved without a rules key, so older builds can read it", () => {
	const plain = { ...emptyState(), lookups: [ { ...lookup, rules: [] } ] };
	assert.deepEqual( JSON.parse( serializeState( plain ) ).lookups, [
		{ id: lookup.id, name: lookup.name, values },
	] );
} );

test( "list rules must name the list's own values, and a field on list rules keeps none of its own", () => {
	const foreign = { ...listRules[ 0 ], optionId: "option-elsewhere" };
	assert.equal( validateLookupList( lookup ), true );
	assert.equal( validateLookupList( { ...lookup, rules: [ foreign ] } ), false );
	assert.equal( validateField( shared, [ dataset ], [ lookup ], [] ), true );
	assert.equal( validateField( custom, [ dataset ], [ lookup ], [] ), true );
	assert.equal(
		validateField(
			lookupField( "review-both", { rulesFrom: "list", rules: listRules } ),
			[ dataset ],
			[ lookup ],
			[]
		),
		false
	);
	assert.equal(
		validateField(
			lookupField( "review-odd", { rulesFrom: "other" as unknown as "list" } ),
			[ dataset ],
			[ lookup ],
			[]
		),
		false
	);
} );

test( "a shared field suggests from its list's rules; a custom field from its own", () => {
	assert.deepEqual( resolveReview( state, shared, record.id, record ), {
		value: "Food",
		status: "suggested",
		term: "cafe",
		fingerprint: resolveReview( state, shared, record.id, record ).fingerprint,
	} );
	assert.equal( resolveReview( state, custom, record.id, record ).value, "Fuel" );
	const noListRules = { ...state, lookups: [ { ...lookup, rules: undefined } ] };
	assert.equal( resolveReview( noListRules, shared, record.id, record ).status, "none" );
} );

test( "editing the list's rules changes what a shared field suggests", () => {
	const edited = {
		...state,
		lookups: [
			{
				...lookup,
				rules: [
					{
						id: `rule-${ fuel.id }`,
						optionId: fuel.id,
						keywords: [ "corner" ],
						match: "contains" as const,
					},
				],
			},
		],
	};
	assert.equal( resolveReview( edited, shared, record.id, record ).value, "Fuel" );
	assert.equal( resolveReview( edited, custom, record.id, record ).value, "Fuel" );
} );

test( "adding a value from a cell keeps the list's rules", () => {
	const key  = tupleKey( dataset.id, record.id, shared.id );
	const next = addAndAssignLookupOption( state, lookup.id, "Travel", key );
	assert.deepEqual( next.lookups[ 0 ].values, [ "Food", "Fuel", "Travel" ] );
	assert.equal( next.lookups[ 0 ].rules, listRules );
} );

test( "a plain Lookup field is saved without a mode, so older builds can read it", () => {
	const plain: ReviewField = {
		id: "review-plain",
		datasetId: dataset.id,
		type: "lookup",
		label: "Plain",
		lookupId: lookup.id,
		settings: defaultLookupSettings( lookup.id ),
	};
	const saved              = JSON.parse( serializeState( { ...state, fields: [ plain ] } ) ).fields[ 0 ];
	assert.deepEqual( Object.keys( saved.settings ).sort(), [ "enabled", "lookupId", "rules", "sourceFieldIds" ] );
	const chosen             = lookupField( "review-chosen", { rulesFrom: "field" } );
	assert.equal( validateField( chosen, [ dataset ], [ lookup ], [] ), true );
	assert.equal( resolveReview( { ...state, fields: [ chosen ] }, chosen, record.id, record ).status, "none" );
} );
