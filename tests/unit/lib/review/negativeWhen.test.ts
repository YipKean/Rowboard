import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetField } from "@/lib/datasets/contracts";
import { negativeRuleFields, negativeRuleFrom, validNegativeWhen, withSign } from "@/lib/review/negativeWhen";
import type { ReviewField } from "@/lib/review/state";

const sources: DatasetField[] = [
	{ id: "text", label: "Message", type: "text" },
	{ id: "payload", label: "Payload", type: "json" },
	{ id: "total", label: "Total", type: "number" },
	{ id: "when", label: "When", type: "date" },
	{ id: "flag", label: "Flag", type: "boolean" },
];
const lookup                  = { id: "lookup-flow", name: "Flow", values: [ "In", "Out" ] };
const reviews: ReviewField[]  = [
	{ id: "flow", datasetId: "d", type: "lookup", label: "Flow", lookupId: lookup.id },
	{ id: "tags", datasetId: "d", type: "multiple", label: "Tags", options: [ "Own" ] },
	{ id: "note", datasetId: "d", type: "text", label: "Note" },
	{ id: "other", datasetId: "d", type: "number", label: "Other" },
	{ id: "day", datasetId: "d", type: "date", label: "Day" },
	{ id: "elsewhere", datasetId: "e", type: "text", label: "Elsewhere" },
	{ id: "self", datasetId: "d", type: "text", label: "Self" },
];

test( "a rule tests source text and numbers, then review choices and text, never number fields", () => {
	const fields = negativeRuleFields( "d", sources, reviews, "self", [ lookup ] );
	assert.deepEqual(
		fields.map( ( field ) => [ field.id, field.type ] ),
		[
			[ "text", "text" ],
			[ "payload", "text" ],
			[ "total", "number" ],
			[ "flow", "lookup" ],
			[ "tags", "lookup" ],
			[ "note", "text" ],
		]
	);
	assert.deepEqual( fields.find( ( field ) => field.id === "flow" )?.options, [ "In", "Out" ] );
	assert.deepEqual( fields.find( ( field ) => field.id === "tags" )?.options, [ "Own" ] );
} );

test( "editor rows become a normalized rule, or null while a row is incomplete", () => {
	const fields = negativeRuleFields( "d", sources, reviews, "self", [ lookup ] );
	assert.deepEqual(
		negativeRuleFrom( [ { fieldId: "text", operator: "contains", value: " debit " } ], fields ),
		[ { fieldId: "text", operator: "contains", value: "debit" } ]
	);
	assert.deepEqual( negativeRuleFrom( [ { fieldId: "flow", operator: "in", values: [ "Out" ] } ], fields ), [
		{ fieldId: "flow", operator: "in", values: [ "Out" ] },
	] );
	for ( const rows of [
		[],
		[ { fieldId: "text", operator: "contains", value: "  " } ],
		[ { fieldId: "total", operator: ">", value: NaN } ],
		[ { fieldId: "text", operator: ">", value: 1 } ],
		[ { fieldId: "when", operator: "after", value: "2026-01-01" } ],
		[ { fieldId: "flow", operator: "in", values: [] } ],
		[ { fieldId: "flow", operator: "empty" } ],
	] ) {
		assert.equal( negativeRuleFrom( rows, fields ), null, JSON.stringify( rows ) );
	}
} );

test( "the rule decides the sign, and zero stays plain zero", () => {
	assert.equal( withSign( 12.5, true ), -12.5 );
	assert.equal( withSign( -12.5, true ), -12.5 );
	assert.equal( withSign( -12.5, false ), 12.5 );
	assert.ok( Object.is( withSign( 0, true ), 0 ) );
} );

test( "the server refuses operators no rule field can take, and reads condition keys in any order", () => {
	const field      = ( negativeWhen: unknown[] ) =>
		( {
			id: "amount",
			datasetId: "d",
			type: "number",
			label: "Amount",
			parseFrom: "text",
			negativeWhen,
		} ) as ReviewField;
	const reordered  = { value: "debit", operator: "contains", fieldId: "text" };
	assert.equal( validNegativeWhen( field( [ { fieldId: "flag", operator: "is", value: true } ] ), [] ), false );
	assert.equal(
		validNegativeWhen( field( [ { fieldId: "when", operator: "before", value: "2026-01-01" } ] ), [] ),
		false
	);
	assert.equal( validNegativeWhen( field( [ { fieldId: "text", operator: "notEmpty" } ] ), [] ), false );
	assert.equal( validNegativeWhen( field( [ reordered ] ), [] ), true );
	for ( const fieldId of [ "flow", "tags", "note" ] ) {
		assert.equal( validNegativeWhen( field( [ { fieldId, operator: ">", value: 2 } ] ), reviews ), false );
	}
	assert.equal(
		validNegativeWhen( field( [ { fieldId: "tags", operator: "in", values: [ "Own" ] } ] ), reviews ),
		true
	);
	assert.equal(
		validNegativeWhen( field( [ { fieldId: "tags", operator: "notIn", values: [ "Own" ] } ] ), reviews ),
		false
	);
	assert.equal(
		validNegativeWhen( field( [ { fieldId: "note", operator: "contains", value: "debit" } ] ), reviews ),
		true
	);
	const ruleFields = negativeRuleFields( "d", sources, reviews, "amount", [ lookup ] );
	assert.equal(
		negativeRuleFrom( [ { fieldId: "tags", operator: "notIn", values: [ "Own" ] } ], ruleFields ),
		null
	);
	assert.equal( validNegativeWhen( field( [ reordered ] ), reviews, ruleFields ), true );
	assert.equal( validNegativeWhen( field( [ { ...reordered, value: " debit " } ] ), [] ), false );
	assert.equal( validNegativeWhen( field( [ { ...reordered, extra: 1 } ] ), [] ), false );
} );

test( "negative rules reject relative periods even without field metadata", () => {
	for ( const operator of [ "pastDays", "thisMonth", "lastMonth" ] ) {
		const condition = { fieldId: "date", operator, ...( operator === "pastDays" ? { value: 30 } : {} ) };
		assert.equal(
			validNegativeWhen(
				{
					id: "amount",
					datasetId: "d",
					type: "number",
					label: "Amount",
					parseFrom: "text",
					negativeWhen: [ condition ],
				} as ReviewField,
				[]
			),
			false
		);
	}
} );
test( "a rule does not take Equals, with or without field metadata", () => {
	const ruleFields = negativeRuleFields( "d", sources, reviews, "amount", [ lookup ] );
	for ( const fieldId of [ "text", "payload", "note" ] ) {
		const condition = { fieldId, operator: "equals", value: "debit" };
		const field     = {
			id: "amount",
			datasetId: "d",
			type: "number",
			label: "Amount",
			parseFrom: "text",
			negativeWhen: [ condition ],
		} as ReviewField;
		assert.equal( negativeRuleFrom( [ condition ], ruleFields ), null );
		assert.equal( validNegativeWhen( field, reviews ), false );
		assert.equal( validNegativeWhen( field, reviews, ruleFields ), false );
		assert.equal( validNegativeWhen( field, [] ), false );
	}
} );
