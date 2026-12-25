import assert from "node:assert/strict";
import { test } from "node:test";
import { conditionDraft, conditionOf, newCondition } from "@/lib/dashboard/filterDraft";
import { matchesConditions, parsePreFilter, type PreFilterField } from "@/lib/dashboard/preFilters";

const fields: PreFilterField[] = [
	{ id: "enabled", label: "Enabled", type: "boolean" },
	{ id: "amount", label: "Amount", type: "number" },
	{ id: "category", label: "Category", type: "lookup", options: [ "Food" ] },
];

test( "boolean filter drafts restore and convert both true and false", () => {
	assert.deepEqual( newCondition( fields[ 0 ] ), {
		fieldId: "enabled",
		operator: "is",
		value: "true",
		values: [],
	} );
	for ( const value of [ true, false ] ) {
		const saved = parsePreFilter(
			{
				id: "boolean-filter",
				label: "Boolean filter",
				enabled: true,
				conditions: [ { fieldId: "enabled", operator: "is", value } ],
			},
			fields
		).conditions[ 0 ];
		const draft = conditionDraft( saved );
		assert.equal( draft.value, String( value ) );
		assert.deepEqual( conditionOf( draft, fields ), saved );
	}
} );

test( "shared condition conversion keeps number and lookup types", () => {
	assert.deepEqual( conditionOf( { fieldId: "amount", operator: ">=", value: "4.5", values: [] }, fields ), {
		fieldId: "amount",
		operator: ">=",
		value: 4.5,
	} );
	assert.deepEqual(
		conditionOf( { fieldId: "category", operator: "in", value: "", values: [ "Food" ] }, fields ),
		{ fieldId: "category", operator: "in", values: [ "Food" ] }
	);
} );

test( "an invalid Boolean draft cannot silently become a false condition", () => {
	const condition = conditionOf( { ...newCondition( fields[ 0 ] ), value: "" }, fields );
	assert.throws( () =>
		parsePreFilter( { id: "flag", label: "Flag", enabled: true, conditions: [ condition ] }, fields )
	);
} );

test( "empty checks save without a value, for any field type, and reopen the same", () => {
	for ( const field of fields ) {
		for ( const operator of [ "empty", "notEmpty" ] as const ) {
			const typed = { ...newCondition( field ), operator, value: "left over", values: [ "Food" ] };
			const saved = parsePreFilter(
				{ id: "blank", label: "Blank", enabled: true, conditions: [ conditionOf( typed, fields ) ] },
				fields
			).conditions[ 0 ];
			assert.deepEqual( saved, { fieldId: field.id, operator } );
			assert.deepEqual( conditionOf( conditionDraft( saved ), fields ), saved );
		}
	}
} );

test( "empty means no value, blank text or no choices; zero and false are values", () => {
	const isEmpty = ( value: unknown ) => {
		const [ empty, notEmpty ] = ( [ "empty", "notEmpty" ] as const ).map( ( operator ) =>
			matchesConditions( [ { fieldId: "category", operator } ], () => value )
		);
		assert.notEqual( empty, notEmpty, JSON.stringify( value ) );
		return empty;
	};
	for ( const value of [ null, undefined, "", "  ", [] ] ) {
		assert.equal( isEmpty( value ), true, JSON.stringify( value ) );
	}
	for ( const value of [ "Food", [ "Food" ], 0, false ] ) {
		assert.equal( isEmpty( value ), false, JSON.stringify( value ) );
	}
} );
