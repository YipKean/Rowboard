import assert from "node:assert/strict";
import { test } from "node:test";
import {
	MAX_INTERVAL_BUCKETS,
	calculateChart,
	calculateChartFromFilteredRecords,
	chartRead,
	filterChartRecords,
	type IndividualChartResult,
	type SummaryChartResult,
} from "@/lib/charts/chartCalculations";
import { TRANSACTIONS_DATASET, individualConfig, record, summaryConfig } from "@/lib/charts/chartFixtures";
import type { ChartRecord, IndividualChartConfig, SummaryChartConfig } from "@/lib/charts/chartTypes";

test( "calculating a chart from already filtered records matches the public filtered calculation", () => {
	const records  = [
		record( "a", { category: "Food", amount: 10 } ),
		record( "b", { category: "Petrol", amount: 20 } ),
	];
	const config   = summaryConfig( {
		group: { fieldId: "category" },
		measure: { calc: "sum", fieldId: "amount" },
		filters: [ { fieldId: "amount", operator: ">", value: 10 } ],
	} );
	const filtered = filterChartRecords( records, config.filters );
	assert.deepEqual(
		calculateChartFromFilteredRecords( filtered, config, TRANSACTIONS_DATASET ),
		calculateChart( records, config, TRANSACTIONS_DATASET )
	);
} );

test( "a partial chart reports the relative field that has not reached its period in either filter order", () => {
	const dataset  = {
		...TRANSACTIONS_DATASET,
		filterFields: [
			...TRANSACTIONS_DATASET.filterFields,
			{ id: "received", label: "Received", type: "date" as const },
			{ id: "posted", label: "Posted", type: "date" as const },
		],
	};
	const records  = [
		record( "a", { received: "2026-12-27", posted: "2026-12-25" } ),
		record( "b", { received: "2026-12-26", posted: "2026-12-23" } ),
	];
	const received = { fieldId: "received", operator: "thisMonth" } as const;
	const posted   = { fieldId: "posted", operator: "lastMonth" } as const;
	const read     = { sourcePartial: true, cursor: null, stop: "end" as const };
	for ( const filters of [
		[ received, posted ],
		[ posted, received ],
	] ) {
		const config   = summaryConfig( { filters } );
		const result   = chartRead( records, config, dataset, "2026-12-29", read );
		assert.equal( result.matching, 0 );
		assert.equal( result.coverage?.notReached, true );
		assert.equal( result.coverage?.oldest, "2026-12-23" );
		assert.equal( result.coverage?.oldestFieldLabel, "Posted" );
		const complete = chartRead( records, config, dataset, "2026-12-29", { ...read, sourcePartial: false } );
		assert.equal( complete.matching, 0 );
		assert.equal( complete.coverage?.notReached, false );
	}
} );

function summary( records: readonly ChartRecord[], config: SummaryChartConfig ): SummaryChartResult {
	const result = calculateChart( records, config, TRANSACTIONS_DATASET );
	assert.ok( result.status === "ok" && result.mode === "summary" );
	return result;
}

function individual( records: readonly ChartRecord[], config: IndividualChartConfig ): IndividualChartResult {
	const result = calculateChart( records, config, TRANSACTIONS_DATASET );
	assert.ok( result.status === "ok" && result.mode === "individual" );
	return result;
}

function dated( dates: string[] ): ChartRecord[] {
	return dates.map( ( date, index ) => record( `r${ index }`, { date, amount: index + 1 } ) );
}

function dateGroups( dates: string[], interval: { size: number; unit: "day" | "week" | "month" } ) {
	return summary( dated( dates ), summaryConfig( { group: { fieldId: "date", interval } } ) ).groups;
}

function numberGroups( values: number[], size: number ) {
	return summary(
		values.map( ( amount, index ) => record( `r${ index }`, { amount } ) ),
		summaryConfig( { group: { fieldId: "amount", interval: { size } } } )
	).groups;
}

function labelled( groups: SummaryChartResult["groups"] ) {
	return groups.map( ( group ) => [ group.label, group.recordIds ] );
}
test( "count, sum and average agree for one category with a missing amount, on either axis", () => {
	const records  = [
		record( "a", { category: "Food", amount: 10 } ),
		record( "b", { category: "Food", amount: 20 } ),
		record( "c", { category: "Food", amount: null } ),
	];
	const measures = [
		{ calc: "count", expected: 3, usable: 3 },
		{ calc: "sum", fieldId: "amount", expected: 30, usable: 2 },
		{ calc: "average", fieldId: "amount", expected: 15, usable: 2 },
	] as const;
	for ( const { expected, usable, ...measure } of measures ) {
		const results = [ "x", "y" ].map( ( groupAxis ) =>
			summary( records, summaryConfig( { measure, groupAxis: groupAxis as "x" | "y" } ) )
		);
		for ( const result of results ) {
			assert.equal( result.groups.length, 1 );
			const [ group ] = result.groups;
			assert.equal( group.value, expected );
			assert.equal( group.count, 3 );
			assert.equal( group.usableCount, usable );
			assert.deepEqual( group.recordIds, [ "a", "b", "c" ] );
		}
		assert.deepEqual( results[ 0 ].groups, results[ 1 ].groups );
		assert.deepEqual( [ results[ 0 ].groupAxis, results[ 1 ].groupAxis ], [ "x", "y" ] );
	}
} );

test( "a group whose measures are all missing is a gap, not zero", () => {
	const records = [
		record( "a", { category: "Food", amount: null } ),
		record( "b", { category: "Petrol", amount: 5 } ),
	];
	for ( const calc of [ "sum", "average" ] as const ) {
		const groups = summary( records, summaryConfig( { measure: { calc, fieldId: "amount" } } ) ).groups;
		assert.equal( groups[ 0 ].value, null );
		assert.equal( groups[ 0 ].count, 1 );
		assert.equal( groups[ 0 ].usableCount, 0 );
		assert.equal( groups[ 1 ].value, 5 );
	}
} );

test( "weeks start on Monday, so Sunday and Monday fall in different weeks", () => {
	const groups = dateGroups( [ "2026-10-04", "2026-10-05", "2026-10-11", "2026-10-12" ], {
		size: 1,
		unit: "week",
	} );
	assert.deepEqual( labelled( groups ), [
		[ "Week of 2026-09-28", [ "r0" ] ],
		[ "Week of 2026-10-05", [ "r1", "r2" ] ],
		[ "Week of 2026-10-12", [ "r3" ] ],
	] );
	assert.equal( groups[ 1 ].lower, "2026-10-05" );
	assert.equal( groups[ 1 ].upper, "2026-10-12" );
	assert.equal( new Set( groups.map( ( group ) => group.key ) ).size, 3 );
} );

test( "months roll over at month and year ends", () => {
	assert.deepEqual( labelled( dateGroups( [ "2026-09-30", "2026-10-01" ], { size: 1, unit: "month" } ) ), [
		[ "Sep 2026", [ "r0" ] ],
		[ "Oct 2026", [ "r1" ] ],
	] );
	const [ december, january ] = dateGroups( [ "2026-12-31", "2027-01-01" ], { size: 1, unit: "month" } );
	assert.equal( december.label, "Dec 2026" );
	assert.equal( december.upper, "2027-01-01" );
	assert.equal( january.label, "Jan 2027" );
	assert.equal( january.lower, "2027-01-01" );
} );

test( "multi-unit date buckets sit on fixed anchors", () => {
	assert.deepEqual(
		labelled(
			dateGroups( [ "2026-10-04", "2026-10-05", "2026-10-11", "2026-10-12" ], { size: 2, unit: "week" } )
		),
		[
			[ "2026-09-28 – 2026-10-11", [ "r0", "r1", "r2" ] ],
			[ "2026-10-12 – 2026-10-25", [ "r3" ] ],
		]
	);
	assert.deepEqual(
		labelled(
			dateGroups( [ "2026-10-15", "2026-11-30", "2026-12-31", "2027-01-01", "2027-03-31" ], {
				size: 3,
				unit: "month",
			} )
		),
		[
			[ "Oct – Dec 2026", [ "r0", "r1", "r2" ] ],
			[ "Jan – Mar 2027", [ "r3", "r4" ] ],
		]
	);
	assert.equal( dateGroups( [ "2026-12-15" ], { size: 5, unit: "month" } )[ 0 ].label, "Sep 2026 – Jan 2027" );
	assert.equal( dateGroups( [ "2026-10-05" ], { size: 3, unit: "day" } )[ 0 ].label, "2026-10-04 – 2026-10-06" );
	assert.equal( dateGroups( [ "1969-12-31" ], { size: 1, unit: "week" } )[ 0 ].label, "Week of 1969-12-29" );
} );

test( "date buckets do not depend on the reader's timezone", () => {
	const original = process.env.TZ;
	try {
		const labels = [ "Pacific/Auckland", "America/Los_Angeles" ].map( ( zone ) => {
			process.env.TZ = zone;
			return labelled( dateGroups( [ "2026-10-04", "2026-10-05" ], { size: 1, unit: "week" } ) );
		} );
		assert.deepEqual( labels[ 0 ], labels[ 1 ] );
		assert.equal( labels[ 0 ][ 1 ][ 0 ], "Week of 2026-10-05" );
	} finally {
		if ( original === undefined ) {
			delete process.env.TZ;
		} else {
			process.env.TZ = original;
		}
	}
} );

test( "numeric buckets include the lower edge and handle negatives", () => {
	const groups = numberGroups( [ -1, -50, -50.01, 0, 49.99, 50 ], 50 );
	assert.deepEqual( labelled( groups ), [
		[ "[−100, −50)", [ "r2" ] ],
		[ "[−50, 0)", [ "r0", "r1" ] ],
		[ "[0, 50)", [ "r3", "r4" ] ],
		[ "[50, 100)", [ "r5" ] ],
	] );
	assert.deepEqual(
		groups.map( ( group ) => [ group.lower, group.upper ] ),
		[
			[ -100, -50 ],
			[ -50, 0 ],
			[ 0, 50 ],
			[ 50, 100 ],
		]
	);
} );

test( "decimal widths put exact edge values in the bucket they start", () => {
	const groups = numberGroups( [ 0.1, 0.2, 0.3, 0.35, 0.1 + 0.2, 0.6, 0.7 ], 0.1 );
	assert.deepEqual( labelled( groups ), [
		[ "[0.1, 0.2)", [ "r0" ] ],
		[ "[0.2, 0.3)", [ "r1" ] ],
		[ "[0.3, 0.4)", [ "r2", "r3", "r4" ] ],
		[ "[0.4, 0.5)", [] ],
		[ "[0.5, 0.6)", [] ],
		[ "[0.6, 0.7)", [ "r5" ] ],
		[ "[0.7, 0.8)", [ "r6" ] ],
	] );
	assert.equal( groups[ 2 ].lower, 0.3 );
	assert.equal( groups[ 2 ].upper, 0.4 );
	assert.equal( numberGroups( [ -0.1 ], 0.1 )[ 0 ].label, "[−0.1, 0.0)" );
	assert.equal( numberGroups( [ 0.75 ], 0.25 )[ 0 ].label, "[0.75, 1.00)" );
} );

test( "filtering out the earliest record keeps the remaining bucket boundaries", () => {
	const dates    = [ "2026-10-04", "2026-10-05", "2026-10-11", "2026-10-12" ];
	const interval = { size: 2, unit: "week" } as const;
	const all      = dateGroups( dates, interval );
	const filtered = summary(
		dated( dates ),
		summaryConfig( {
			group: { fieldId: "date", interval },
			filters: [ { fieldId: "date", operator: "after", value: "2026-10-04" } ],
		} )
	).groups;
	assert.deepEqual( labelled( filtered ), [
		[ "2026-09-28 – 2026-10-11", [ "r1", "r2" ] ],
		[ "2026-10-12 – 2026-10-25", [ "r3" ] ],
	] );
	assert.deepEqual(
		filtered.map( ( group ) => [ group.key, group.lower, group.upper ] ),
		all.map( ( group ) => [ group.key, group.lower, group.upper ] )
	);

	const first        = numberGroups( [ 3, 60, 110 ], 50 );
	const withoutFirst = summary(
		[ 3, 60, 110 ].map( ( amount, index ) => record( `r${ index }`, { amount } ) ),
		summaryConfig( {
			group: { fieldId: "amount", interval: { size: 50 } },
			filters: [ { fieldId: "amount", operator: ">", value: 3 } ],
		} )
	).groups;
	assert.deepEqual(
		withoutFirst.map( ( group ) => group.label ),
		first.slice( 1 ).map( ( group ) => group.label )
	);
} );

test( "text, date and number groups without an interval share equal values and sort", () => {
	const records = [
		record( "a", { category: "Parking", date: "2026-10-03", amount: 12 } ),
		record( "b", { category: "Food", date: "2026-10-02", amount: 8.5 } ),
		record( "c", { category: "Parking", date: "2026-10-03", amount: 12 } ),
		record( "d", { category: "Entertainment", date: "2026-10-01", amount: 40 } ),
	];
	assert.deepEqual( labelled( summary( records, summaryConfig() ).groups ), [
		[ "Entertainment", [ "d" ] ],
		[ "Food", [ "b" ] ],
		[ "Parking", [ "a", "c" ] ],
	] );
	assert.deepEqual( labelled( summary( records, summaryConfig( { group: { fieldId: "date" } } ) ).groups ), [
		[ "2026-10-01", [ "d" ] ],
		[ "2026-10-02", [ "b" ] ],
		[ "2026-10-03", [ "a", "c" ] ],
	] );
	assert.deepEqual( labelled( summary( records, summaryConfig( { group: { fieldId: "amount" } } ) ).groups ), [
		[ "8.5", [ "b" ] ],
		[ "12", [ "a", "c" ] ],
		[ "40", [ "d" ] ],
	] );
} );

test( "an interval that would make more than 200 buckets returns a typed refusal", () => {
	const within = summary(
		dated( [ "2026-01-01", "2026-07-19" ] ),
		summaryConfig( { group: { fieldId: "date", interval: { size: 1, unit: "day" } } } )
	);
	assert.equal( within.groups.length, MAX_INTERVAL_BUCKETS );
	const over   = calculateChart(
		dated( [ "2026-01-01", "2026-07-20" ] ),
		summaryConfig( { group: { fieldId: "date", interval: { size: 1, unit: "day" } } } ),
		TRANSACTIONS_DATASET
	);
	assert.deepEqual( over, { status: "too-many-groups", count: 201, limit: MAX_INTERVAL_BUCKETS } );
	const tiny   = calculateChart(
		[ 0, 1000 ].map( ( amount, index ) => record( `r${ index }`, { amount } ) ),
		summaryConfig( { group: { fieldId: "amount", interval: { size: 0.001 } } } ),
		TRANSACTIONS_DATASET
	);
	assert.equal( tiny.status, "too-many-groups" );
} );

test( "individual mode plots complete points, merges overlaps and counts omissions", () => {
	const records = [
		record( "a", { category: "Food", amount: 10 } ),
		record( "b", { category: "Food", amount: 10 } ),
		record( "c", { category: "Food", amount: 20 } ),
		record( "d", { category: null, amount: 5 } ),
		record( "e", { category: "Parking", amount: null } ),
	];
	const result  = individual( records, individualConfig() );
	assert.deepEqual(
		result.points.map( ( { x, y, recordIds, count } ) => ( { x, y, recordIds, count } ) ),
		[
			{ x: "Food", y: 10, recordIds: [ "a", "b" ], count: 2 },
			{ x: "Food", y: 20, recordIds: [ "c" ], count: 1 },
		]
	);
	assert.equal( result.omittedCount, 2 );
	assert.equal( result.recordCount, 5 );

	const swapped = individual( records, individualConfig( { xFieldId: "amount", yFieldId: "category" } ) );
	assert.deepEqual(
		swapped.points.map( ( point ) => [ point.x, point.y, point.count ] ),
		[
			[ 10, "Food", 2 ],
			[ 20, "Food", 1 ],
		]
	);
	assert.equal( swapped.omittedCount, 2 );
} );
