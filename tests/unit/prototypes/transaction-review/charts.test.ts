import assert from "node:assert/strict";
import { test } from "node:test";
import {
	MISSING_GROUP_KEY,
	MISSING_GROUP_LABEL,
	calculateChart,
	filterChartRecords,
	type SummaryChartResult,
} from "@/lib/charts/chartCalculations";
import { individualConfig, record, summaryConfig } from "@/lib/charts/chartFixtures";
import type { ChartRecord, IndividualChartConfig, SummaryChartConfig } from "@/lib/charts/chartTypes";
import { datasetRecords } from "@/app/prototypes/transaction-review/chartDatasets";
import { prototypeChartDataset } from "@/app/prototypes/transaction-review/chartSchemas";
import {
	createDefaultState,
	createLookupOptionRegistry,
	restoreState,
} from "@/app/prototypes/transaction-review/model";
import { tableItems, type ChartItem } from "@/app/prototypes/transaction-review/tableLayouts";

const categories   = [ "Food", "Petrol", "Parking", "Entertainment" ];
const validSummary = summaryConfig( { measure: { calc: "sum", fieldId: "amount" } } );

function datasetFor( config: SummaryChartConfig ) {
	const dataset = prototypeChartDataset( config.datasetId, categories );
	assert.ok( dataset );
	return dataset;
}

function labelled( groups: SummaryChartResult["groups"] ) {
	return groups.map( ( group ) => [ group.label, group.recordIds ] );
}

function summary( records: readonly ChartRecord[], config: SummaryChartConfig ): SummaryChartResult {
	const result = calculateChart( records, config, datasetFor( config ) );
	assert.ok( result.status === "ok" && result.mode === "summary" );
	return result;
}

test( "an empty interval reads as zero while a populated one with no usable values is a gap", () => {
	const state                 = createDefaultState();
	const records               = datasetRecords( state, "temperature" );
	const weekly                = ( measure: SummaryChartConfig["measure"] ) =>
		summary(
			records,
			summaryConfig( {
				datasetId: "temperature",
				group: { fieldId: "recordedOn", interval: { size: 1, unit: "week" } },
				measure,
			} )
		).groups;
	const average               = weekly( { calc: "average", fieldId: "temperature" } );
	assert.deepEqual(
		average.map( ( group ) => group.label ),
		[
			"Week of 2026-09-21",
			"Week of 2026-09-28",
			"Week of 2026-10-05",
			"Week of 2026-10-12",
			"Week of 2026-10-19",
			"Week of 2026-10-26",
			"Week of 2026-11-02",
		]
	);
	const [ allMissing, empty ] = [ average[ 3 ], average[ 4 ] ];
	assert.deepEqual( [ allMissing.count, allMissing.usableCount, allMissing.value ], [ 4, 0, null ] );
	assert.deepEqual( [ empty.count, empty.usableCount, empty.value ], [ 0, 0, null ] );
	assert.deepEqual( empty.recordIds, [] );

	const sum   = weekly( { calc: "sum", fieldId: "temperature" } );
	assert.equal( sum[ 3 ].value, null );
	assert.equal( sum[ 4 ].value, 0 );
	const count = weekly( { calc: "count" } );
	assert.deepEqual( [ count[ 3 ].value, count[ 4 ].value ], [ 4, 0 ] );
	assert.equal( average[ 2 ].usableCount, 7 );
} );

test( "the temperature fixture holds the shapes the calculations depend on", () => {
	const records                = datasetRecords( createDefaultState(), "temperature" );
	const dates                  = records.map( ( item ) => String( item.values.recordedOn ) );
	assert.ok( records.length >= 30 && records.length <= 45 );
	assert.deepEqual(
		records.slice( 0, 3 ).map( ( item ) => item.id ),
		[ "temp-001", "temp-002", "temp-003" ]
	);
	assert.ok( dates.every( ( date ) => date >= "2026-09-20" && date <= "2026-11-10" ) );
	const inWeek                 = ( from: string, to: string ) =>
		records.filter(
			( item ) => String( item.values.recordedOn ) >= from && String( item.values.recordedOn ) <= to
		);
	const missingTemperatureWeek = inWeek( "2026-10-12", "2026-10-18" );
	assert.ok( missingTemperatureWeek.length > 0 );
	assert.ok( missingTemperatureWeek.every( ( item ) => item.values.temperature === null ) );
	assert.equal( inWeek( "2026-10-19", "2026-10-25" ).length, 0 );
	assert.ok( inWeek( "2026-10-05", "2026-10-11" ).length > 0 );
	assert.ok( inWeek( "2026-10-26", "2026-11-01" ).length > 0 );
	for ( const pair of [
		[ "2026-09-27", "2026-09-28" ],
		[ "2026-10-04", "2026-10-05" ],
		[ "2026-11-01", "2026-11-02" ],
	] ) {
		assert.ok( pair.every( ( date ) => dates.includes( date ) ) );
	}
	assert.ok(
		dates.includes( "2026-09-30" ) &&
			dates.includes( "2026-10-01" ) &&
			dates.includes( "2026-10-31" ) &&
			dates.includes( "2026-11-01" )
	);
	assert.ok( records.filter( ( item ) => item.values.humidity === null ).length >= 3 );
	assert.equal( new Set( records.map( ( item ) => item.values.station ) ).size, 3 );
} );
test( "records without a group value share one Missing group sorted last", () => {
	const state   = createDefaultState();
	const records = datasetRecords( state, "transactions" );
	const groups  = summary( records, summaryConfig() ).groups;
	assert.deepEqual(
		groups.map( ( group ) => [ group.label, group.count ] ),
		[
			[ "Entertainment", 1 ],
			[ "Food", 1 ],
			[ "Parking", 2 ],
			[ "Petrol", 3 ],
			[ MISSING_GROUP_LABEL, 5 ],
		]
	);
	const missing = groups[ groups.length - 1 ];
	assert.equal( missing.key, MISSING_GROUP_KEY );
	assert.equal( MISSING_GROUP_LABEL, "(Missing)" );
	assert.equal( missing.lower, null );
	assert.deepEqual( missing.recordIds, [ "tx-007", "tx-008", "tx-009", "tx-010", "tx-012" ] );
	const petrol  = summary( records, summaryConfig( { measure: { calc: "sum", fieldId: "amount" } } ) ).groups[ 3 ];
	assert.ok( Math.abs( ( petrol.value ?? 0 ) - 204.2 ) < 1e-9 );

	const unbucketedDate = [ record( "x", { date: null, amount: 1 } ) ];
	const byDate         = summary(
		unbucketedDate,
		summaryConfig( { group: { fieldId: "date", interval: { size: 1, unit: "day" } } } )
	).groups;
	assert.deepEqual( labelled( byDate ), [ [ MISSING_GROUP_LABEL, [ "x" ] ] ] );
} );
test( "a chart's filters apply to the full dataset before grouping", () => {
	const state   = createDefaultState();
	const records = datasetRecords( state, "transactions" );
	const petrol  = summaryConfig( { filters: [ { fieldId: "category", operator: "in", values: [ "Petrol" ] } ] } );
	const before  = summary( records, petrol );
	assert.deepEqual(
		before.groups.map( ( group ) => [ group.label, group.count ] ),
		[ [ "Petrol", 3 ] ]
	);
	assert.equal( before.recordCount, 3 );

	const large = summaryConfig( {
		filters: [ { fieldId: "amount", operator: ">=", value: 40 } ],
		measure: { calc: "average", fieldId: "amount" },
	} );
	const other = summary( records, large );
	assert.deepEqual(
		other.groups.map( ( group ) => [ group.label, group.count ] ),
		[
			[ "Food", 1 ],
			[ "Petrol", 3 ],
			[ MISSING_GROUP_LABEL, 1 ],
		]
	);
	assert.ok( Math.abs( ( other.groups[ 1 ].value ?? 0 ) - 68.0666667 ) < 1e-6 );
	assert.deepEqual( summary( records, petrol ), before );
	const none  = summary(
		records,
		summaryConfig( { filters: [ { fieldId: "merchant", operator: "contains", value: "zzz" } ] } )
	);
	assert.deepEqual( [ none.groups, none.recordCount ], [ [], 0 ] );

	const snapshot = structuredClone( records );
	filterChartRecords( records, petrol.filters );
	assert.deepEqual( records, snapshot );
} );

test( "dataset records follow the transaction state without custom fields", () => {
	const state                       = createDefaultState();
	state.manualOverrides[ "tx-009" ] = "Food";
	state.manualOverrides[ "tx-001" ] = null;
	state.addedTransactions.push( {
		id: "added-bad-date",
		merchant: "Odd date",
		amount: 5,
		date: "2026-02-31",
		automaticCategory: "Parking",
		suggestion: null,
	} );
	state.annotations[ "tx-001" ]     = { notes: "not charted" };
	const records                     = datasetRecords( state, "transactions" );
	const byId                        = new Map( records.map( ( item ) => [ item.id, item.values ] ) );
	assert.equal( records.length, 13 );
	assert.deepEqual( byId.get( "tx-001" ), {
		date: "2026-10-02",
		merchant: "Shell Jalan Ampang",
		category: null,
		amount: 86.4,
	} );
	assert.equal( byId.get( "tx-009" )?.category, "Food" );
	assert.equal( byId.get( "added-bad-date" )?.date, null );
	assert.deepEqual(
		Object.keys( byId.get( "tx-001" ) ?? {} ).sort(),
		prototypeChartDataset( "transactions", categories )
			?.fields.map( ( field ) => field.id )
			.sort()
	);

	const fields = prototypeChartDataset( "transactions", [ "Food", "Gadgets" ] )?.filterFields;
	assert.deepEqual(
		fields?.find( ( field ) => field.id === "category" ),
		{ id: "category", label: "Category", type: "lookup", options: [ "Food", "Gadgets" ] }
	);
	assert.equal( fields?.find( ( field ) => field.id === "merchant" )?.type, "text" );
	assert.deepEqual(
		prototypeChartDataset( "temperature", [] )?.filterFields.find( ( field ) => field.id === "station" )
			?.options,
		[ "Kuala Lumpur", "Petaling Jaya", "Putrajaya" ]
	);
} );
function chartItem(
	id: string,
	config: SummaryChartConfig | IndividualChartConfig,
	span: "half" | "full" = "half"
): ChartItem {
	return { kind: "chart", id, title: `Chart ${ id }`, span, config };
}

const temperatureWeekly = summaryConfig( {
	datasetId: "temperature",
	group: { fieldId: "recordedOn", interval: { size: 1, unit: "week" } },
	measure: { calc: "average", fieldId: "temperature" },
	groupAxis: "y",
	filters: [ { fieldId: "station", operator: "in", values: [ "Putrajaya" ] } ],
} );

test( "a mixed view and a chart-only view survive a save and reopen", () => {
	const state                     = createDefaultState();
	state.viewLayouts.daily.items   = [
		chartItem( "chart-spend", validSummary, "full" ),
		...state.viewLayouts.daily.items,
		chartItem( "chart-temp", temperatureWeekly ),
		chartItem(
			"chart-points",
			individualConfig( { filters: [ { fieldId: "amount", operator: ">", value: 1 } ] } )
		),
	];
	state.viewLayouts.monthly.items = [ chartItem( "chart-only", summaryConfig( { groupAxis: "y" } ) ) ];
	delete state.visibility.monthly;
	delete state.preFilters.monthly;

	const restored = restoreState( JSON.stringify( state ) );
	assert.deepEqual( restored, state );
	assert.deepEqual(
		restored.viewLayouts.daily.items.map( ( item ) => item.id ),
		[ "chart-spend", "daily", "chart-temp", "chart-points" ]
	);
	assert.equal( tableItems( restored.viewLayouts.monthly ).length, 0 );
	assert.equal( restored.visibility.monthly, undefined );
	assert.deepEqual(
		calculateChart(
			datasetRecords( restored, "temperature" ),
			temperatureWeekly,
			datasetFor( temperatureWeekly )
		),
		calculateChart( datasetRecords( state, "temperature" ), temperatureWeekly, datasetFor( temperatureWeekly ) )
	);
} );

test( "a chart filter on Category follows the saved categories", () => {
	const state         = createDefaultState();
	const gadgets       = summaryConfig( {
		filters: [ { fieldId: "category", operator: "in", values: [ "Gadgets" ] } ],
	} );
	state.viewLayouts.daily.items.push( chartItem( "chart-gadgets", gadgets ) );
	assert.throws(
		() => restoreState( JSON.stringify( state ) ),
		/Invalid saved chart configuration: filterInvalid/
	);
	state.categories.push( "Gadgets" );
	state.lookupOptions = createLookupOptionRegistry( state, state.lookupOptions );
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );
} );

test( "saved charts that break a rule are rejected", () => {
	const base                                                              = createDefaultState();
	base.viewLayouts.daily.items.push( chartItem( "chart-a", validSummary ) );
	const restoreWith                                                       = ( mutate: ( chart: Record<string, unknown> ) => void ) => {
		const saved = JSON.parse( JSON.stringify( base ) );
		mutate( saved.viewLayouts.daily.items[ 1 ] );
		return () => restoreState( JSON.stringify( saved ) );
	};
	assert.doesNotThrow( restoreWith( () => {} ) );
	const mutations: [string, ( chart: Record<string, unknown> ) => void][] = [
		[ "blank title", ( chart ) => ( chart.title = "  " ) ],
		[ "long title", ( chart ) => ( chart.title = "x".repeat( 81 ) ) ],
		[ "bad span", ( chart ) => ( chart.span = "wide" ) ],
		[ "bad id", ( chart ) => ( chart.id = "Bad Id" ) ],
		[ "table id", ( chart ) => ( chart.id = "daily" ) ],
		[ "other view's table id", ( chart ) => ( chart.id = "monthly" ) ],
		[ "no config", ( chart ) => delete chart.config ],
		[ "unknown dataset", ( chart ) => Object.assign( chart.config as object, { datasetId: "x" } ) ],
		[
			"measure field not numeric",
			( chart ) =>
				Object.assign( chart.config as object, { measure: { calc: "sum", fieldId: "merchant" } } ),
		],
		[
			"interval on text",
			( chart ) =>
				Object.assign( chart.config as object, {
					group: { fieldId: "merchant", interval: { size: 2 } },
				} ),
		],
		[
			"field from another dataset",
			( chart ) => Object.assign( chart.config as object, { group: { fieldId: "station" } } ),
		],
	];
	for ( const [ name, mutate ] of mutations ) {
		assert.throws( restoreWith( mutate ), Error, name );
	}
	const duplicate                                                         = JSON.parse( JSON.stringify( base ) );
	duplicate.viewLayouts.monthly.items.push( structuredClone( duplicate.viewLayouts.daily.items[ 1 ] ) );
	assert.throws( () => restoreState( JSON.stringify( duplicate ) ) );
} );

test( "a view holds at most eight items counting tables and charts", () => {
	const state = createDefaultState();
	state.viewLayouts.daily.items.push(
		...Array.from( { length: 7 }, ( _, index ) => chartItem( `chart-${ index }`, validSummary ) )
	);
	assert.equal( state.viewLayouts.daily.items.length, 8 );
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );
	state.viewLayouts.daily.items.push( chartItem( "chart-extra", validSummary ) );
	assert.throws( () => restoreState( JSON.stringify( state ) ) );
} );
