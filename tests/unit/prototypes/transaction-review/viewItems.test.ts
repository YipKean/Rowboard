import assert from "node:assert/strict";
import { test } from "node:test";
import type { SummaryChartConfig } from "@/lib/charts/chartTypes";
import { createDefaultState, restoreState } from "@/app/prototypes/transaction-review/model";
import { MAX_ITEMS_PER_VIEW, tableItems } from "@/app/prototypes/transaction-review/tableLayouts";
import {
	canAddItem,
	canRemoveItem,
	nextItemId,
	withNewChart,
	withNewTable,
	withUpdatedChart,
	withoutItem,
} from "@/app/prototypes/transaction-review/viewItems";

const config: SummaryChartConfig = {
	datasetId: "transactions",
	mode: "summary",
	group: { fieldId: "category" },
	measure: { calc: "count" },
	groupAxis: "x",
	filters: [],
};
const settings                   = { title: "Spending", span: "half" as const, config };

test( "item ids are unique across every view, item and table-keyed record", () => {
	const state                      = createDefaultState();
	assert.equal( nextItemId( state, "chart", "r1" ), "chart-r1-0" );
	state.viewLayouts.monthly.items.push( {
		kind: "chart",
		id: "chart-r1-0",
		title: "Other view",
		span: "half",
		config,
	} );
	assert.equal( nextItemId( state, "chart", "r1" ), "chart-r1-1" );
	state.visibility[ "table-r1-0" ] = [];
	state.fieldOrder[ "table-r1-1" ] = [];
	assert.equal( nextItemId( state, "table", "r1" ), "table-r1-2" );
} );

test( "a new table copies the original's settings or starts from the view defaults", () => {
	const state            = createDefaultState();
	state.visibility.daily = [ "notes" ];
	state.fieldOrder.daily = [ "notes", "category" ];
	Object.assign( tableItems( state.viewLayouts.daily )[ 0 ], { showAmount: false } );
	const copied           = withNewTable( state, "daily", "r1", ( n ) => `Table ${ n }` );
	const copy             = tableItems( copied.viewLayouts.daily )[ 1 ];
	assert.deepEqual(
		[ copy.id, copy.title, copy.span, copy.showAmount ],
		[ "table-r1-0", "Table 2", "half", false ]
	);
	assert.deepEqual( copied.visibility[ copy.id ], [ "notes" ] );
	assert.deepEqual( copied.fieldOrder[ copy.id ], [ "notes", "category" ] );

	const without = withoutItem( withNewChart( state, "daily", "r1", settings ).state, "daily", "daily" );
	const fresh   = withNewTable( without, "daily", "r1", ( n ) => `Table ${ n }` );
	const table   = tableItems( fresh.viewLayouts.daily )[ 0 ];
	assert.deepEqual( fresh.visibility[ table.id ], [ "reimbursable", "notes" ] );
	assert.equal( fresh.fieldOrder[ table.id ], undefined );
	assert.equal( table.showAmount, undefined );
	assert.equal( fresh.preFilters[ table.id ].length, 3 );
	assert.deepEqual( restoreState( JSON.stringify( fresh ) ), fresh );
} );

test( "charts append with a fresh id and update in place", () => {
	const state            = createDefaultState();
	const added            = withNewChart( state, "daily", "r1", settings );
	assert.equal( added.id, "chart-r1-0" );
	const [ table, chart ] = added.state.viewLayouts.daily.items;
	assert.equal( table.kind, "table" );
	assert.deepEqual( chart, { kind: "chart", id: "chart-r1-0", ...settings } );
	assert.equal( state.viewLayouts.daily.items.length, 1 );

	const updated = withUpdatedChart( added.state, "daily", "chart-r1-0", {
		...settings,
		title: "Renamed",
		span: "full",
	} );
	assert.deepEqual(
		updated.viewLayouts.daily.items.map( ( item ) => [ item.id, item.title ] ),
		[
			[ "daily", "Transactions to review" ],
			[ "chart-r1-0", "Renamed" ],
		]
	);
	// Updating by a table id never turns a table into a chart.
	assert.deepEqual(
		withUpdatedChart( added.state, "daily", "daily", settings ).viewLayouts,
		added.state.viewLayouts
	);
} );

test( "a view is capped at eight items and never emptied", () => {
	let state = createDefaultState();
	for ( let count = 1; count < MAX_ITEMS_PER_VIEW; count++ ) {
		state = withNewChart( state, "daily", "r1", settings ).state;
	}
	assert.equal( state.viewLayouts.daily.items.length, MAX_ITEMS_PER_VIEW );
	assert.equal( canAddItem( state, "daily" ), false );
	assert.equal( canAddItem( state, "monthly" ), true );
	assert.equal( withNewChart( state, "daily", "r1", settings ).id, null );
	assert.equal(
		withNewTable( state, "daily", "r1", () => "No room" ),
		state
	);

	const single = createDefaultState();
	assert.equal( canRemoveItem( single, "daily" ), false );
	assert.equal( withoutItem( single, "daily", "daily" ), single );
} );

test( "removing a table drops its saved records and removing a chart keeps them", () => {
	const state        = withNewChart( createDefaultState(), "daily", "r1", settings ).state;
	const withoutChart = withoutItem( state, "daily", "chart-r1-0" );
	assert.deepEqual( withoutChart.visibility, state.visibility );
	assert.deepEqual(
		withoutChart.viewLayouts.daily.items.map( ( item ) => item.id ),
		[ "daily" ]
	);

	const withoutTable = withoutItem( state, "daily", "daily" );
	assert.equal( withoutTable.visibility.daily, undefined );
	assert.equal( withoutTable.preFilters.daily, undefined );
	assert.deepEqual( withoutTable.visibility.monthly, state.visibility.monthly );
	assert.deepEqual(
		withoutTable.viewLayouts.daily.items.map( ( item ) => item.id ),
		[ "chart-r1-0" ]
	);
	assert.deepEqual( restoreState( JSON.stringify( withoutTable ) ), withoutTable );
	assert.equal( withoutItem( state, "daily", "missing" ), state );
} );
