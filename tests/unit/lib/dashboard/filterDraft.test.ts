import assert from "node:assert/strict";
import { test } from "node:test";
import { conditionDraft, conditionOf, newCondition } from "@/lib/dashboard/filterDraft";
import { matchesConditions, parsePreFilter, type PreFilterField } from "@/lib/dashboard/preFilters";

const fields: PreFilterField[] = [
	{ id: "enabled", label: "Enabled", type: "boolean" },
	{ id: "amount", label: "Amount", type: "number" },
	{ id: "category", label: "Category", type: "lookup", options: [ "Food" ] },
];

const textFields: PreFilterField[] = [ ...fields, { id: "merchant", label: "Merchant", type: "text" } ];
const equalsFilter                 = ( value: unknown, known?: PreFilterField[] ) =>
	parsePreFilter(
		{
			id: "exact",
			label: "Exact",
			enabled: true,
			conditions: [ { fieldId: "merchant", operator: "equals", value } ],
		},
		known
	).conditions[ 0 ];

test( "Equals saves trimmed text and matches the whole value, ignoring case and outer spaces", () => {
	const saved = equalsFilter( " Grab ", textFields );
	assert.deepEqual( saved, { fieldId: "merchant", operator: "equals", value: "Grab" } );
	assert.deepEqual( conditionOf( conditionDraft( saved ), textFields ), saved );
	for ( const [ query, value, expected ] of [
		[ "Grab", "grab", true ],
		[ "grab", " GRAB ", true ],
		[ " grab ", "Grab", true ],
		[ "Grab", "GrabFood", false ],
		[ "GrabFood", "Grab", false ],
		[ "Grab Food", "grab food", true ],
		[ "Grab Food", "Grab  Food", false ],
		[ "Grab  Food", "Grab  Food", true ],
		[ "星巴克", " 星巴克 ", true ],
		[ "星巴克", "星巴克咖啡", false ],
		[ "5", 5, false ],
		[ "true", true, false ],
		[ "Grab", [ "Grab" ], false ],
		[ "Grab", { name: "Grab" }, false ],
		[ "Grab", "", false ],
		[ "Grab", null, false ],
		[ "Grab", undefined, false ],
	] as const ) {
		const condition = { fieldId: "merchant", operator: "equals" as const, value: query };
		assert.equal(
			matchesConditions( [ condition ], () => value ),
			expected,
			JSON.stringify( [ query, value ] )
		);
	}
} );

test( "Equals refuses blank, oversized and non-text queries, with and without field metadata", () => {
	for ( const known of [ textFields, undefined ] ) {
		for ( const value of [ "", "   ", "x".repeat( 501 ), 5, null, undefined, [ "Grab" ] ] ) {
			assert.throws( () => equalsFilter( value, known ), JSON.stringify( value ) );
		}
		assert.ok( equalsFilter( "x".repeat( 500 ), known ) );
	}
	for ( const field of fields ) {
		const condition = { fieldId: field.id, operator: "equals", value: "Food" };
		assert.throws( () =>
			parsePreFilter(
				{ id: "exact", label: "Exact", enabled: true, conditions: [ condition ] },
				textFields
			)
		);
	}
} );

test( "a new text condition still starts on Contains", () => {
	assert.equal( newCondition( textFields.at( -1 )! ).operator, "contains" );
} );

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

test( "Is none of validates lookup options, round-trips, and excludes any overlap", () => {
	const saved = parsePreFilter(
		{
			id: "exclude-category",
			label: "Exclude category",
			enabled: true,
			conditions: [ { fieldId: "category", operator: "notIn", values: [ "Food" ] } ],
		},
		fields
	).conditions[ 0 ];
	assert.deepEqual( saved, { fieldId: "category", operator: "notIn", values: [ "Food" ] } );
	assert.deepEqual( conditionOf( conditionDraft( saved ), fields ), saved );
	for ( const value of [ "Food", [ "Food" ], [ "Own transfer" ], [ "Food", "Own transfer" ] ] ) {
		assert.equal(
			matchesConditions( [ saved ], () => value ),
			value === "Food" || ( Array.isArray( value ) && value.includes( "Food" ) ) ? false : true
		);
	}
	for ( const value of [ null, undefined, "", "  ", [] ] ) {
		assert.equal(
			matchesConditions( [ saved ], () => value ),
			true,
			JSON.stringify( value )
		);
	}
	for ( const values of [ [], [ "Missing" ], [ "Food", "Food" ], Array( 101 ).fill( "Food" ) ] ) {
		assert.throws( () =>
			parsePreFilter(
				{
					id: "exclude-category",
					label: "Exclude category",
					enabled: true,
					conditions: [ { fieldId: "category", operator: "notIn", values } ],
				},
				fields
			)
		);
	}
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
