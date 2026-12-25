import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetRecord } from "@/lib/datasets/contracts";
import type { ParsedNumber } from "@/lib/review/numberParser";
import {
	createCachedResolver,
	emptyState,
	lookupOptions,
	numberPosition,
	resolveReview,
	tupleKey,
	type ReviewField,
	type ReviewResolution,
	type ReviewState,
} from "@/features/dashboard/review/model/reviewState";

const datasetId             = "demo";
const lookup                = { id: "lookup-category", name: "Category", values: [ "Food", "Fuel" ] };
const [ food, fuel ]        = lookupOptions( lookup );
const category: ReviewField = {
	id: "category",
	datasetId,
	type: "lookup",
	label: "Category",
	lookupId: lookup.id,
	settings: {
		lookupId: lookup.id,
		enabled: true,
		sourceFieldIds: [ "text" ],
		rules: [
			{ id: "rule-food", optionId: food.id, keywords: [ "cafe", "shared" ], match: "contains" },
			{ id: "rule-fuel", optionId: fuel.id, keywords: [ "shell", "shared" ], match: "contains" },
		],
	},
};
const amount: ReviewField   = { id: "amount", datasetId, type: "number", label: "Amount", parseFrom: "text" };
const note: ReviewField     = { id: "note", datasetId, type: "text", label: "Note" };
const state: ReviewState    = { ...emptyState(), lookups: [ lookup ], fields: [ category, amount, note ] };

function record( text: string ): DatasetRecord {
	return { id: "r1", text };
}

test( "a missing review field resolves to none", () => {
	assert.deepEqual( resolveReview( state, { ...note, id: "gone" }, "r1", record( "x" ) ), {
		value: null,
		status: "none",
	} );
	assert.deepEqual( resolveReview( emptyState(), note, "r1", record( "x" ) ), { value: null, status: "none" } );
} );

test( "a field with nothing to suggest resolves to none", () => {
	assert.deepEqual( resolveReview( state, note, "r1", record( "x" ) ), { value: null, status: "none" } );
} );

test( "a parsed number field takes the first number and keeps all of them", () => {
	const result = resolveReview( state, amount, "r1", record( "Paid 12.50 then 3" ) );
	assert.equal( result.status, "parsed" );
	assert.equal( result.value, result.numbers?.[ 0 ].value );
	assert.equal( result.numbers?.length, 2 );
} );

test( "a parsed number field with no numbers resolves to none and keeps the empty list", () => {
	assert.deepEqual( resolveReview( state, amount, "r1", record( "no digits here" ) ), {
		value: null,
		status: "none",
		numbers: [],
	} );
} );

test( "a saved override wins over the parser and keeps the numbers", () => {
	const saved  = {
		...state,
		annotations: { [ tupleKey( datasetId, "r1", amount.id ) ]: { status: "confirmed" as const, value: 3 } },
	};
	const result = resolveReview( saved, amount, "r1", record( "Paid 12.50 then 3" ) );
	assert.equal( result.status, "confirmed" );
	assert.equal( result.value, 3 );
	assert.equal( result.numbers?.length, 2 );
} );

test( "lookup resolves to suggested, conflict, dismissed, or none", () => {
	const suggested = resolveReview( state, category, "r1", record( "The Cafe" ) );
	assert.equal( suggested.status, "suggested" );
	assert.equal( suggested.value, "Food" );
	assert.equal( suggested.term, "cafe" );

	const conflict = resolveReview( state, category, "r1", record( "shared place" ) );
	assert.equal( conflict.status, "conflict" );
	assert.equal( conflict.value, null );
	assert.deepEqual( conflict.candidates, [ "Food", "Fuel" ] );
	assert.equal( conflict.term, "shared, shared" );

	const key       = tupleKey( datasetId, "r1", category.id );
	const dismissed = resolveReview(
		{ ...state, dismissals: { [ key ]: suggested.fingerprint! } },
		category,
		"r1",
		record( "The Cafe" )
	);
	assert.deepEqual( dismissed, { value: null, status: "dismissed", fingerprint: suggested.fingerprint } );

	const none = resolveReview( state, category, "r1", record( "Book shop" ) );
	assert.equal( none.status, "none" );
	assert.equal( none.value, null );
} );

test( "a saved review value for the source text feeds the suggestion", () => {
	const saved = {
		...state,
		annotations: { [ tupleKey( datasetId, "r1", "text" ) ]: { status: "manual" as const, value: "Shell" } },
	};
	assert.equal( resolveReview( saved, category, "r1", record( "unrelated" ) ).value, "Fuel" );
} );

test( "the cache computes once per state, record, and field", () => {
	let runs       = 0;
	const resolver = createCachedResolver( ( ...args ) => {
		runs += 1;
		return resolveReview( ...args );
	} );
	const first    = record( "The Cafe" );
	const one      = resolver( state, category, "r1", first );
	assert.equal( resolver( state, category, "r1", first ), one );
	assert.equal( runs, 1 );

	assert.notEqual( resolver( state, category, "r1", record( "The Cafe" ) ), one );
	assert.equal( runs, 2 );

	const other = resolver( state, amount, "r1", first );
	assert.notEqual( other, one );
	assert.equal( resolver( state, amount, "r1", first ), other );
	assert.equal( runs, 3 );

	const sameField = { ...category, label: "Renamed" };
	assert.equal( resolver( state, sameField, "r1", first ), one );
	assert.equal( runs, 3 );

	assert.notEqual( resolver( { ...state }, category, "r1", first ), one );
	assert.equal( runs, 4 );
} );

test( "a new state object recomputes, so a dismissal or edit changes the outcome", () => {
	const resolver  = createCachedResolver();
	const target    = record( "The Cafe" );
	const suggested = resolver( state, category, "r1", target );
	assert.equal( suggested.status, "suggested" );

	const key       = tupleKey( datasetId, "r1", category.id );
	const dismissed = { ...state, dismissals: { [ key ]: suggested.fingerprint! } };
	assert.equal( resolver( dismissed, category, "r1", target ).status, "dismissed" );

	const edited = { ...state, annotations: { [ key ]: { status: "manual" as const, value: fuel.id } } };
	assert.equal( resolver( edited, category, "r1", target ).value, "Fuel" );
	assert.equal( resolver( edited, category, "r1", target ).status, "manual" );
} );

const debit                    = { fieldId: "direction", operator: "contains" as const, value: "debit" };
const signed: ReviewField      = { ...amount, id: "signed", label: "Signed", negativeWhen: [ debit ] };
const signedState: ReviewState = { ...state, fields: [ ...state.fields, signed ] };

test( "a Negative when rule makes a parsed number negative on a match and positive otherwise", () => {
	const paid     = resolveReview( signedState, signed, "r1", {
		id: "r1",
		text: "Paid 12.50",
		direction: "debit",
	} );
	assert.deepEqual( [ paid.value, paid.status, paid.negative ], [ -12.5, "parsed", true ] );
	const received = resolveReview( signedState, signed, "r1", {
		id: "r1",
		text: "Got -12.50",
		direction: "credit",
	} );
	assert.deepEqual( [ received.value, received.negative ], [ 12.5, false ] );
	const missing  = resolveReview( signedState, signed, "r1", { id: "r1", text: "Paid 4" } );
	assert.deepEqual( [ missing.value, missing.negative ], [ 4, false ] );
	const zero     = resolveReview( signedState, signed, "r1", { id: "r1", text: "Paid 0", direction: "debit" } );
	assert.ok( Object.is( zero.value, 0 ) );
	assert.equal( resolveReview( state, amount, "r1", record( "Paid 12.50" ) ).negative, undefined );
} );

test( "a picked number follows the rule; a typed number is kept as typed", () => {
	const key    = tupleKey( datasetId, "r1", signed.id );
	const target = { id: "r1", text: "Paid 12.50 then 3", direction: "debit" };
	const picked = resolveReview(
		{ ...signedState, annotations: { [ key ]: { status: "confirmed", value: 3 } } },
		signed,
		"r1",
		target
	);
	assert.deepEqual( [ picked.value, picked.status, picked.negative ], [ -3, "confirmed", true ] );
	const typed  = resolveReview(
		{ ...signedState, annotations: { [ key ]: { status: "manual", value: 3 } } },
		signed,
		"r1",
		target
	);
	assert.deepEqual( [ typed.value, typed.status, typed.negative ], [ 3, "manual", undefined ] );
} );

test( "a rule can test a review choice, and the cached resolver computes that choice once", () => {
	const fuelCost: ReviewField = {
		...amount,
		id: "fuel-cost",
		label: "Fuel cost",
		negativeWhen: [ { fieldId: category.id, operator: "in", values: [ "Fuel" ] } ],
	};
	const withRule              = { ...state, fields: [ ...state.fields, fuelCost ] };
	assert.equal( resolveReview( withRule, fuelCost, "r1", record( "Shell 40" ) ).value, -40 );
	assert.equal( resolveReview( withRule, fuelCost, "r1", record( "Cafe 40" ) ).value, 40 );

	// Counts every computation, nested ones included: the rule's read of Category goes
	// through the cache, so asking for Category afterwards computes nothing.
	const computed: string[] = [];
	const resolver           = createCachedResolver( ( ...args ) => {
		computed.push( args[ 1 ].id );
		return resolveReview( ...args );
	} );
	const target             = record( "Shell 40" );
	assert.equal( resolver( withRule, fuelCost, "r1", target ).value, -40 );
	assert.deepEqual( computed, [ fuelCost.id, category.id ] );
	assert.equal( resolver( withRule, category, "r1", target ).value, "Fuel" );
	assert.deepEqual( computed, [ fuelCost.id, category.id ] );
} );

test( "the number picker marks the saved number even when a sign rule shows two the same", () => {
	const key    = tupleKey( datasetId, "r1", signed.id );
	const target = { id: "r1", text: "Got 10 back, paid -10", direction: "debit" };
	const pick   = ( value: number ) =>
		resolveReview(
			{ ...signedState, annotations: { [ key ]: { status: "confirmed", value } } },
			signed,
			"r1",
			target
		) as ReviewResolution & { numbers: ParsedNumber[] };
	assert.deepEqual( [ pick( -10 ).value, numberPosition( pick( -10 ) ) ], [ -10, 2 ] );
	assert.deepEqual( [ pick( 10 ).value, numberPosition( pick( 10 ) ) ], [ -10, 1 ] );
} );

test( "a parser copies a source number field as it is", () => {
	const copied: ReviewField = { ...signed, id: "copied", parseFrom: "total" };
	const withCopy            = { ...state, fields: [ ...state.fields, copied ] };
	const result              = resolveReview( withCopy, copied, "r1", { id: "r1", total: 18.9, direction: "debit" } );
	assert.deepEqual( [ result.value, result.status, result.numbers?.length ], [ -18.9, "parsed", 1 ] );
	assert.equal( resolveReview( withCopy, copied, "r1", { id: "r1", total: null } ).status, "none" );
} );
