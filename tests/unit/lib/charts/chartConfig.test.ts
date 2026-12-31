import assert from "node:assert/strict";
import { test } from "node:test";
import { filterChartRecords } from "@/lib/charts/chartCalculations";
import { chartConfigError, checkChartConfig, checkChartConfigShape } from "@/lib/charts/chartConfig";
import { fixtureDataset, individualConfig, summaryConfig } from "@/lib/charts/chartFixtures";
import type { ChartConfigErrorCode } from "@/lib/charts/chartTypes";

const validSummary                                     = summaryConfig( { measure: { calc: "sum", fieldId: "amount" } } );
const manyFilters                                      = Array.from( { length: 9 }, () => ( { fieldId: "amount", operator: ">", value: 1 } ) );
const invalidDrafts: [unknown, ChartConfigErrorCode][] = [
	[ null, "invalidConfig" ],
	[ {}, "datasetRequired" ],
	[ { datasetId: "weather" }, "datasetRequired" ],
	[ { datasetId: "transactions" }, "modeRequired" ],
	[ { ...validSummary, mode: "scatter" }, "modeRequired" ],
	[ { ...validSummary, group: undefined }, "groupFieldRequired" ],
	[ { ...validSummary, group: { fieldId: "" } }, "groupFieldRequired" ],
	[ { ...validSummary, group: { fieldId: "station" } }, "groupFieldUnavailable" ],
	[ { ...validSummary, group: { fieldId: "merchant", interval: { size: 1 } } }, "intervalNotAllowed" ],
	[ { ...validSummary, group: { fieldId: "date", interval: { size: 0, unit: "day" } } }, "intervalInvalid" ],
	[
		{ ...validSummary, group: { fieldId: "date", interval: { size: 1.5, unit: "day" } } },
		"intervalInvalid",
	],
	[
		{ ...validSummary, group: { fieldId: "date", interval: { size: 1001, unit: "day" } } },
		"intervalInvalid",
	],
	[ { ...validSummary, group: { fieldId: "date", interval: { size: 2, unit: "year" } } }, "intervalInvalid" ],
	[ { ...validSummary, group: { fieldId: "date", interval: { size: 2 } } }, "intervalInvalid" ],
	[ { ...validSummary, group: { fieldId: "amount", interval: { size: -5 } } }, "intervalInvalid" ],
	[ { ...validSummary, group: { fieldId: "amount", interval: { size: Infinity } } }, "intervalInvalid" ],
	[
		{ ...validSummary, group: { fieldId: "amount", interval: { size: 5, unit: "day" } } },
		"intervalInvalid",
	],
	[ { ...validSummary, measure: undefined }, "measureRequired" ],
	[ { ...validSummary, measure: { calc: "median", fieldId: "amount" } }, "measureRequired" ],
	[ { ...validSummary, measure: { calc: "sum" } }, "measureFieldRequired" ],
	[ { ...validSummary, measure: { calc: "sum", fieldId: "humidity" } }, "measureFieldUnavailable" ],
	[ { ...validSummary, measure: { calc: "average", fieldId: "merchant" } }, "measureFieldNotNumeric" ],
	[ { ...validSummary, measure: { calc: "count", fieldId: "amount" } }, "measureFieldNotAllowed" ],
	[ { ...validSummary, groupAxis: "z" }, "groupAxisInvalid" ],
	[ { ...validSummary, filters: undefined }, "filtersInvalid" ],
	[ { ...validSummary, filters: manyFilters }, "tooManyFilters" ],
	[ { ...validSummary, filters: [ { operator: "in", values: [ "Food" ] } ] }, "filterFieldRequired" ],
	[
		{ ...validSummary, filters: [ { fieldId: "station", operator: "in", values: [ "Putrajaya" ] } ] },
		"filterFieldUnavailable",
	],
	[
		{ ...validSummary, filters: [ { fieldId: "category", operator: "in", values: [ "Gadgets" ] } ] },
		"filterInvalid",
	],
	[
		{ ...validSummary, filters: [ { fieldId: "amount", operator: "contains", value: "x" } ] },
		"filterInvalid",
	],
	[ { datasetId: "temperature", mode: "individual", filters: [], yFieldId: "humidity" }, "xFieldRequired" ],
	[
		{
			datasetId: "temperature",
			mode: "individual",
			filters: [],
			xFieldId: "amount",
			yFieldId: "humidity",
		},
		"xFieldUnavailable",
	],
	[ { datasetId: "temperature", mode: "individual", filters: [], xFieldId: "recordedOn" }, "yFieldRequired" ],
	[
		{
			datasetId: "temperature",
			mode: "individual",
			filters: [],
			xFieldId: "recordedOn",
			yFieldId: "merchant",
		},
		"yFieldUnavailable",
	],
];
test( "chart drafts report why they cannot be added", () => {
	for ( const [ draft, code ] of invalidDrafts ) {
		assert.equal( chartConfigError( draft, fixtureDataset ), code, JSON.stringify( draft ) );
	}
	assert.equal( chartConfigError( validSummary, fixtureDataset ), null );
	assert.equal( chartConfigError( individualConfig(), fixtureDataset ), null );
} );

test( "a valid draft is normalised and its filters are trimmed", () => {
	const checked = checkChartConfig(
		{
			datasetId: "transactions",
			mode: "summary",
			group: { fieldId: "date", interval: { size: 2, unit: "week" }, stale: 1 },
			measure: { calc: "average", fieldId: "amount" },
			xFieldId: "left over from individual mode",
			filters: [
				{ fieldId: "merchant", operator: "contains", value: "  shell " },
				{ fieldId: "category", operator: "in", values: [ "Food" ] },
				{ fieldId: "date", operator: "before", value: "2026-10-31" },
				{ fieldId: "amount", operator: ">=", value: 10 },
			],
		},
		fixtureDataset
	);
	assert.deepEqual( checked, {
		ok: true,
		config: {
			datasetId: "transactions",
			mode: "summary",
			group: { fieldId: "date", interval: { size: 2, unit: "week" } },
			measure: { calc: "average", fieldId: "amount" },
			groupAxis: "x",
			filters: [
				{ fieldId: "merchant", operator: "contains", value: "shell" },
				{ fieldId: "category", operator: "in", values: [ "Food" ] },
				{ fieldId: "date", operator: "before", value: "2026-10-31" },
				{ fieldId: "amount", operator: ">=", value: 10 },
			],
		},
	} );
} );

test( "a chart takes Equals on text only, trimmed, and leaves out longer text", () => {
	const draft   = ( fieldId: string, value: unknown ) => ( {
		...validSummary,
		filters: [ { fieldId, operator: "equals", value } ],
	} );
	const checked = checkChartConfig( draft( "merchant", " Grab " ), fixtureDataset );
	assert.ok( checked.ok );
	assert.deepEqual( checked.config.filters, [ { fieldId: "merchant", operator: "equals", value: "Grab" } ] );
	const records = [ "grab", " GRAB ", "GrabFood", 5 ].map( ( merchant, index ) => ( {
		id: String( index ),
		values: { merchant },
	} ) );
	assert.deepEqual(
		filterChartRecords( records, checked.config.filters ).map( ( record ) => record.id ),
		[ "0", "1" ]
	);
	for ( const [ fieldId, value ] of [
		[ "merchant", "  " ],
		[ "merchant", 5 ],
		[ "category", "Food" ],
		[ "amount", "5" ],
		[ "date", "2026-10-31" ],
	] as const ) {
		assert.equal( chartConfigError( draft( fieldId, value ), fixtureDataset ), "filterInvalid", fieldId );
	}
} );

test( "a saved chart's structure is checked without its dataset", () => {
	const orphan                                     = {
		datasetId: "gone",
		mode: "summary",
		group: { fieldId: "removed", interval: { size: 2, unit: "week" } },
		measure: { calc: "average", fieldId: "removed-too" },
		filters: [ { fieldId: "removed", operator: "contains", value: " x " } ],
		stale: 1,
	};
	assert.deepEqual( checkChartConfigShape( orphan ), {
		ok: true,
		config: {
			datasetId: "gone",
			mode: "summary",
			group: { fieldId: "removed", interval: { size: 2, unit: "week" } },
			measure: { calc: "average", fieldId: "removed-too" },
			groupAxis: "x",
			filters: [ { fieldId: "removed", operator: "contains", value: "x" } ],
		},
	} );
	const damaged: [unknown, ChartConfigErrorCode][] = [
		[ null, "invalidConfig" ],
		[ { mode: "summary" }, "datasetRequired" ],
		[ { datasetId: "d", mode: "pie" }, "modeRequired" ],
		[ { ...orphan, group: {} }, "groupFieldRequired" ],
		[ { ...orphan, group: { fieldId: "a", interval: { size: 0, unit: "day" } } }, "intervalInvalid" ],
		[ { ...orphan, measure: { calc: "sum" } }, "measureFieldRequired" ],
		[ { ...orphan, filters: undefined }, "filtersInvalid" ],
		[ { ...orphan, filters: [ { fieldId: "a", operator: "contains", value: 3 } ] }, "filterInvalid" ],
		[ { datasetId: "d", mode: "individual", filters: [], xFieldId: "a" }, "yFieldRequired" ],
	];
	for ( const [ draft, code ] of damaged ) {
		const checked = checkChartConfigShape( draft );
		assert.equal( checked.ok ? "ok" : checked.error, code, JSON.stringify( draft ) );
	}
	assert.equal(
		checkChartConfigShape( {
			datasetId: "d",
			mode: "individual",
			filters: [],
			xFieldId: "a",
			yFieldId: "b",
		} ).ok,
		true
	);
} );
