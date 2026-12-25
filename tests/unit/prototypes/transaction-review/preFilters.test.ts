import assert from "node:assert/strict";
import { test } from "node:test";
import {
	createDefaultState,
	deleteCustomField,
	preFilterFields,
	restoreState,
} from "@/app/prototypes/transaction-review/model";
import {
	defaultPreFilters,
	matchesPreFilter,
	parsePreFilter,
	restorePreFilters,
	type PreFilterCondition,
} from "@/app/prototypes/transaction-review/preFilters";

function matches( condition: PreFilterCondition, value: unknown ) {
	return matchesPreFilter(
		{ id: "test", label: "Test", enabled: true, conditions: [ condition ] },
		() => value
	);
}

test( "pre-filters match lookup alternatives and strictly typed boolean and numeric values", () => {
	assert.equal(
		matches( { fieldId: "category", operator: "in", values: [ "Food", "Petrol" ] }, "Petrol" ),
		true
	);
	assert.equal(
		matches( { fieldId: "category", operator: "in", values: [ "Food", "Petrol" ] }, [ "Parking", "Food" ] ),
		true
	);
	assert.equal( matches( { fieldId: "category", operator: "in", values: [ "Food" ] }, "Parking" ), false );
	assert.equal( matches( { fieldId: "boolean", operator: "is", value: false }, false ), true );
	assert.equal( matches( { fieldId: "boolean", operator: "is", value: false }, null ), false );
	for ( const [ operator, boundaryResult ] of [
		[ ">", false ],
		[ "<", false ],
		[ ">=", true ],
		[ "<=", true ],
		[ "=", true ],
	] as const ) {
		const condition = { fieldId: "amount", operator, value: 0 };
		assert.equal( matches( condition, 0 ), boundaryResult );
		for ( const missing of [ "", null, undefined, NaN, Infinity, "0" ] ) {
			assert.equal( matches( condition, missing ), false );
		}
	}
	assert.equal( matches( { fieldId: "amount", operator: ">", value: -1 }, 0 ), true );
	assert.equal( matches( { fieldId: "amount", operator: "<", value: 1 }, 0 ), true );
} );

test( "date bounds are exclusive and combined conditions all have to match", () => {
	const filter                          = {
		id: "range",
		label: "Range",
		enabled: true,
		conditions: [
			{ fieldId: "category", operator: "in", values: [ "Food", "Petrol" ] },
			{ fieldId: "date", operator: "after", value: "2026-10-01" },
			{ fieldId: "date", operator: "before", value: "2026-10-10" },
			{ fieldId: "amount", operator: ">=", value: 20 },
		] as PreFilterCondition[],
	};
	const values: Record<string, unknown> = { category: "Food", date: "2026-10-05", amount: 20 };
	assert.equal(
		matchesPreFilter( filter, ( id ) => values[ id ] ),
		true
	);
	for ( const date of [ "2026-10-01", "2026-10-10", "2026-02-30", "", null ] ) {
		assert.equal(
			matchesPreFilter( filter, ( id ) => ( id === "date" ? date : values[ id ] ) ),
			false
		);
	}
	assert.equal(
		matchesPreFilter( filter, ( id ) => ( id === "amount" ? 19 : values[ id ] ) ),
		false
	);
} );

test( "restoring pre-filters migrates old records and rejects invalid or stale conditions", () => {
	const state                 = createDefaultState();
	const fields                = preFilterFields( state );
	const legacy                = { ...state } as Record<string, unknown>;
	delete legacy.preFilters;
	assert.deepEqual( restoreState( JSON.stringify( legacy ) ).preFilters.daily, defaultPreFilters() );
	const restored              = restorePreFilters( undefined, fields );
	restored.daily[ 0 ].enabled = false;
	assert.equal( restored.monthly[ 0 ].enabled, true );
	const base                  = { id: "custom", label: "Custom", enabled: true };
	for ( const condition of [
		{ fieldId: "missing", operator: "=", value: 1 },
		{ fieldId: "category", operator: "in", values: [] },
		{ fieldId: "category", operator: "in", values: [ "Missing" ] },
		{ fieldId: "category", operator: "in", values: [ "Food", "Food" ] },
		{ fieldId: "date", operator: "before", value: "2026-02-30" },
		{ fieldId: "amount", operator: "=", value: "" },
		{ fieldId: "amount", operator: "=", value: Infinity },
		{ fieldId: "reimbursable", operator: "is", value: "false" },
	] ) {
		assert.throws( () => parsePreFilter( { ...base, conditions: [ condition ] }, fields ) );
	}
	assert.throws( () =>
		restorePreFilters( { daily: [ ...defaultPreFilters(), defaultPreFilters()[ 0 ] ], monthly: [] }, fields )
	);
} );

test( "saved filter identities survive field renames and filters using deleted fields are removed", () => {
	const state             = createDefaultState();
	state.fields.push( {
		id: "field-score",
		label: "Score",
		type: "number",
		options: [],
		optionsFromCategories: false,
	} );
	const filter            = {
		id: "high-score",
		label: "High score",
		enabled: true,
		conditions: [ { fieldId: "field-score", operator: ">", value: 5 } ] as PreFilterCondition[],
	};
	state.preFilters.daily.push( filter );
	state.preFilters.monthly.push( filter );
	state.fields[ 0 ].label = "Rating";
	assert.deepEqual( restoreState( JSON.stringify( state ) ).preFilters.daily.at( -1 ), filter );
	const removed           = deleteCustomField( state, "field-score" );
	assert.deepEqual( removed.preFilters.daily, defaultPreFilters() );
	assert.deepEqual( removed.preFilters.monthly, defaultPreFilters() );
	assert.deepEqual( restoreState( JSON.stringify( removed ) ).preFilters, removed.preFilters );
} );
