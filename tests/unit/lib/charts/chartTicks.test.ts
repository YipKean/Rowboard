import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateChart } from "@/lib/charts/chartCalculations";
import { compactTickLabels } from "@/lib/charts/chartTicks";
import { TRANSACTIONS_DATASET } from "@/lib/charts/chartFixtures";
import type { ChartInterval, ChartRecord, SummaryChartConfig } from "@/lib/charts/chartTypes";

function groupsFor( dates: ( string | null )[], interval?: ChartInterval, fieldId = "date" ) {
	const records: ChartRecord[]     = dates.map( ( date, index ) => ( {
		id: `r${ index }`,
		values: { date, category: date, amount: index + 1 },
	} ) );
	const config: SummaryChartConfig = {
		datasetId: "transactions",
		mode: "summary",
		group: { fieldId, ...( interval ? { interval } : {} ) },
		measure: { calc: "count" },
		groupAxis: "x",
		filters: [],
	};
	const result                     = calculateChart( records, config, TRANSACTIONS_DATASET );
	assert.ok( result.status === "ok" && result.mode === "summary" );
	return result.groups;
}

function ticks(
	dates: ( string | null )[],
	interval?: ChartInterval,
	type: "date" | "text" | "number" = "date"
) {
	return compactTickLabels( groupsFor( dates, interval ), { type, interval } );
}

test( "weekly buckets read as the Monday they start on", () => {
	assert.deepEqual(
		ticks( [ "2026-09-25", "2026-10-04", "2026-10-05", "2026-10-26", "2026-11-03" ], {
			size: 1,
			unit: "week",
		} ),
		[ "21 Sep", "28 Sep", "5 Oct", "12 Oct", "19 Oct", "26 Oct", "2 Nov" ]
	);
	assert.deepEqual( ticks( [ "2026-10-07" ], { size: 1, unit: "day" } ), [ "7 Oct" ] );
} );

test( "multi-day and multi-week buckets read as a range", () => {
	assert.deepEqual( ticks( [ "2026-10-04", "2026-10-05", "2026-10-12" ], { size: 2, unit: "week" } ), [
		"28 Sep – 11 Oct",
		"12 Oct – 25 Oct",
	] );
	assert.deepEqual( ticks( [ "2026-10-05" ], { size: 3, unit: "day" } ), [ "4 Oct – 6 Oct" ] );
} );

test( "month buckets read as a month name or a range of them", () => {
	assert.deepEqual( ticks( [ "2026-09-30", "2026-10-01" ], { size: 1, unit: "month" } ), [ "Sep", "Oct" ] );
	assert.deepEqual( ticks( [ "2026-10-15", "2026-12-31" ], { size: 3, unit: "month" } ), [ "Oct – Dec" ] );
} );

test( "the year appears only when the buckets cross a calendar year", () => {
	assert.deepEqual( ticks( [ "2026-12-15", "2027-01-02" ], { size: 1, unit: "month" } ), [
		"Dec 2026",
		"Jan 2027",
	] );
	assert.deepEqual( ticks( [ "2026-12-29", "2027-01-05" ], { size: 1, unit: "week" } ), [
		"28 Dec 2026",
		"4 Jan 2027",
	] );
	assert.deepEqual( ticks( [ "2026-10-15", "2027-03-31" ], { size: 3, unit: "month" } ), [
		"Oct – Dec 2026",
		"Jan – Mar 2027",
	] );
	assert.deepEqual( ticks( [ "2026-12-15" ], { size: 5, unit: "month" } ), [ "Sep 2026 – Jan 2027" ] );
	assert.deepEqual( ticks( [ "2026-12-31", "2027-01-01" ], { size: 1, unit: "day" } ), [
		"31 Dec 2026",
		"1 Jan 2027",
	] );
} );

test( "exact dates use the short day, and other groups keep their labels", () => {
	assert.deepEqual( ticks( [ "2026-10-02", "2026-10-11", null ] ), [ "2 Oct", "11 Oct", "(Missing)" ] );
	assert.deepEqual( ticks( [ "2026-12-31", "2027-01-01" ] ), [ "31 Dec 2026", "1 Jan 2027" ] );
	assert.deepEqual( ticks( [ "2026-10-02", null ], { size: 1, unit: "week" } ), [ "28 Sep", "(Missing)" ] );
	const text    = groupsFor( [ "2026-10-02" ], undefined, "category" );
	assert.deepEqual(
		compactTickLabels( text, { type: "text" } ),
		text.map( ( group ) => group.label )
	);
	const numbers = groupsFor( [ "2026-10-02" ], { size: 5 }, "amount" );
	assert.deepEqual(
		compactTickLabels( numbers, { type: "number", interval: { size: 5 } } ),
		numbers.map( ( group ) => group.label )
	);
} );
