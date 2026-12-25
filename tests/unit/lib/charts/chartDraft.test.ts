import assert from "node:assert/strict";
import { test } from "node:test";
import {
	COUNT_CHOICE,
	changeDataset,
	changeGroupField,
	changeMode,
	draftFromChart,
	draftToCandidate,
	type ChartDraft,
	emptyDraft,
	enableInterval,
	intervalSizeValid,
	swapAxes,
} from "@/lib/charts/chartDraft";
import { checkChartConfig, chartConfigError } from "@/lib/charts/chartConfig";
import type { ChartConfig, SummaryChartConfig } from "@/lib/charts/chartTypes";
import { fixtureDataset } from "@/lib/charts/chartFixtures";

const candidate = ( draft: ChartDraft ) => draftToCandidate( draft, fixtureDataset( draft.datasetId ) );

function summaryDraft() {
	return {
		...changeDataset( emptyDraft(), "transactions" ),
		groupFieldId: "category",
		measureChoice: "amount",
	};
}

test( "a new draft explains what is missing until it is complete", () => {
	const draft       = emptyDraft();
	assert.equal( chartConfigError( candidate( draft ), fixtureDataset ), "datasetRequired" );
	const withDataset = changeDataset( draft, "transactions" );
	assert.equal( chartConfigError( candidate( withDataset ), fixtureDataset ), "groupFieldRequired" );
	const grouped     = changeGroupField( withDataset, "category" );
	assert.equal( chartConfigError( candidate( grouped ), fixtureDataset ), "measureRequired" );
	const counted     = { ...grouped, measureChoice: COUNT_CHOICE };
	const checked     = checkChartConfig( candidate( counted ), fixtureDataset );
	assert.deepEqual( checked, {
		ok: true,
		config: {
			datasetId: "transactions",
			mode: "summary",
			group: { fieldId: "category" },
			measure: { calc: "count" },
			groupAxis: "x",
			filters: [],
		},
	} );
} );

test( "swapping flips the group axis in summaries and exchanges the fields in point charts", () => {
	const draft   = summaryDraft();
	const swapped = swapAxes( draft );
	assert.equal( swapped.groupAxis, "y" );
	assert.deepEqual( { ...swapped, groupAxis: "x" }, { ...draft, groupAxis: "x" } );
	assert.deepEqual( swapAxes( swapped ), draft );

	const points    = { ...changeMode( draft, "individual" ), xFieldId: "category", yFieldId: "amount" };
	const exchanged = swapAxes( points );
	assert.deepEqual( [ exchanged.xFieldId, exchanged.yFieldId ], [ "amount", "category" ] );
	assert.equal( exchanged.groupAxis, points.groupAxis );
} );

test( "changing the dataset clears selections and filters but keeps the chart's own choices", () => {
	const draft = {
		...summaryDraft(),
		title: "Mine",
		span: "full" as const,
		groupAxis: "y" as const,
		filters: [ { fieldId: "amount", operator: ">", value: "3", values: [] } ],
	};
	const next  = changeDataset( draft, "temperature" );
	assert.deepEqual( next, {
		...emptyDraft(),
		title: "Mine",
		span: "full",
		groupAxis: "y",
		datasetId: "temperature",
	} );
	assert.equal( changeMode( draft, "individual" ).filters.length, 1 );
	assert.equal( changeMode( draft, "individual" ).groupFieldId, "" );
} );

test( "interval sizes follow the field type", () => {
	assert.equal( intervalSizeValid( "2", "date" ), true );
	assert.equal( intervalSizeValid( "1000", "date" ), true );
	for ( const bad of [ "", "0", "1.5", "1001", "-2", "abc" ] ) {
		assert.equal( intervalSizeValid( bad, "date" ), false, bad );
	}
	assert.equal( intervalSizeValid( "0.25", "number" ), true );
	for ( const bad of [ "", "0", "-1", "abc" ] ) {
		assert.equal( intervalSizeValid( bad, "number" ), false, bad );
	}
	assert.deepEqual( enableInterval( "date" ), { enabled: true, size: "1", unit: "day" } );
	assert.equal( enableInterval( "number" ).size, "" );
} );

test( "intervals reach the config as numbers and only on date and number fields", () => {
	const byDate  = {
		...changeDataset( emptyDraft(), "temperature" ),
		groupFieldId: "recordedOn",
		measureChoice: "temperature",
		calc: "average" as const,
		interval: { enabled: true, size: "2", unit: "week" as const },
	};
	const checked = checkChartConfig( candidate( byDate ), fixtureDataset );
	assert.ok( checked.ok );
	assert.deepEqual( ( checked.config as SummaryChartConfig ).group, {
		fieldId: "recordedOn",
		interval: { size: 2, unit: "week" },
	} );
	assert.equal(
		chartConfigError(
			candidate( { ...byDate, interval: { ...byDate.interval, size: "" } } ),
			fixtureDataset
		),
		"intervalInvalid"
	);
	const text    = changeGroupField( byDate, "station" );
	assert.equal( text.interval.enabled, false );
	assert.equal( chartConfigError( candidate( text ), fixtureDataset ), null );
} );

test( "filter conditions keep their types and invalid ones block the chart", () => {
	const draft   = {
		...summaryDraft(),
		filters: [
			{ fieldId: "category", operator: "in", value: "", values: [ "Food" ] },
			{ fieldId: "amount", operator: ">=", value: "40", values: [] },
		],
	};
	const checked = checkChartConfig( candidate( draft ), fixtureDataset );
	assert.ok( checked.ok );
	assert.deepEqual( checked.config.filters, [
		{ fieldId: "category", operator: "in", values: [ "Food" ] },
		{ fieldId: "amount", operator: ">=", value: 40 },
	] );
	for ( const filters of [
		[ { fieldId: "amount", operator: ">", value: "", values: [] } ],
		[ { fieldId: "category", operator: "in", value: "", values: [] } ],
	] ) {
		assert.equal( chartConfigError( candidate( { ...draft, filters } ), fixtureDataset ), "filterInvalid" );
	}
} );

test( "a saved chart opens as the draft that rebuilds it", () => {
	const configs: ChartConfig[] = [
		{
			datasetId: "transactions",
			mode: "summary",
			group: { fieldId: "date", interval: { size: 3, unit: "month" } },
			measure: { calc: "average", fieldId: "amount" },
			groupAxis: "y",
			filters: [
				{ fieldId: "category", operator: "in", values: [ "Food", "Petrol" ] },
				{ fieldId: "merchant", operator: "contains", value: "shell" },
			],
		},
		{
			datasetId: "temperature",
			mode: "individual",
			xFieldId: "recordedOn",
			yFieldId: "humidity",
			filters: [ { fieldId: "humidity", operator: "<=", value: 80 } ],
		},
		{
			datasetId: "transactions",
			mode: "summary",
			group: { fieldId: "amount", interval: { size: 12.5 } },
			measure: { calc: "count" },
			groupAxis: "x",
			filters: [],
		},
	];
	for ( const config of configs ) {
		const draft = draftFromChart( { title: "Custom", span: "full", config }, () => "Generated" );
		assert.equal( draft.title, "Custom" );
		assert.equal( draft.span, "full" );
		assert.deepEqual( checkChartConfig( candidate( draft ), fixtureDataset ), { ok: true, config } );
	}
	assert.equal(
		draftFromChart( { title: "Generated", span: "half", config: configs[ 1 ] }, () => "Generated" ).title,
		""
	);
} );
