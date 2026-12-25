import assert from "node:assert/strict";
import { test } from "node:test";
import {
	MAX_VIEW_ITEMS,
	tableItem,
	type DashboardChartItem,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import { reconcileViewFields } from "@/features/dashboard/model/reconcileView";
import {
	canAddItem,
	canRemoveItem,
	chartItems,
	tableItems,
	withAddedItem,
	withDuplicatedTable,
	withMovedItem,
	withNewItemIds,
	withReorderedItem,
	withUpdatedChart,
	withUpdatedTable,
	withoutItem,
} from "@/features/dashboard/model/viewItems";

function table( id: string ) {
	return tableItem( {
		id,
		title: id,
		datasetId: "demo",
		span: "half",
		visibleRows: 10,
		refreshSeconds: 30,
		fields: [ { fieldId: "name", label: "Name", width: 180 } ],
		filters: [],
		reviewFieldIds: [ "review-gone" ],
	} );
}

function chart( id: string ): DashboardChartItem {
	return {
		kind: "chart",
		id,
		title: id,
		span: "half",
		config: {
			datasetId: "demo",
			mode: "summary",
			group: { fieldId: "name" },
			measure: { calc: "count" },
			groupAxis: "x",
			filters: [],
		},
	};
}

function view( ...items: DashboardViewConfig["items"] ): DashboardViewConfig {
	return { id: "v", name: "View", items };
}

const ids = ( config: DashboardViewConfig ) => config.items.map( ( item ) => item.id );

test( "items keep their order and a chart can sit before a table", () => {
	const mixed = view( table( "t1" ), chart( "c1" ), table( "t2" ) );
	assert.deepEqual( ids( withReorderedItem( mixed, "c1", "t1" ) ), [ "c1", "t1", "t2" ] );
	assert.deepEqual( ids( withMovedItem( mixed, "t1", 1 ) ), [ "c1", "t1", "t2" ] );
	assert.equal( withMovedItem( mixed, "t1", -1 ), mixed );
	assert.equal( withReorderedItem( mixed, "t1", "t1" ), mixed );
	assert.equal( withReorderedItem( mixed, "t1", "missing" ), mixed );
	assert.deepEqual(
		tableItems( mixed ).map( ( item ) => item.id ),
		[ "t1", "t2" ]
	);
	assert.deepEqual(
		chartItems( mixed ).map( ( item ) => item.id ),
		[ "c1" ]
	);
} );

test( "a view holds at most eight items and never goes empty", () => {
	let full     = view( table( "t0" ) );
	for ( let index = 1; index < MAX_VIEW_ITEMS; index++ ) {
		full = withAddedItem( full, chart( `c${ index }` ) );
	}
	assert.equal( full.items.length, MAX_VIEW_ITEMS );
	assert.equal( canAddItem( full ), false );
	assert.equal( withAddedItem( full, chart( "extra" ) ), full );
	assert.equal( withDuplicatedTable( full, "t0", "copy", "Copy" ), full );
	const single = view( chart( "only" ) );
	assert.equal( canRemoveItem( single ), false );
	assert.equal( withoutItem( single, "only" ), single );
	assert.deepEqual( ids( withoutItem( view( table( "a" ), chart( "b" ) ), "a" ) ), [ "b" ] );
} );

test( "updates touch only the item of their kind and id", () => {
	const mixed    = view( table( "x" ), chart( "y" ) );
	const renamed  = withUpdatedTable( mixed, "x", ( current ) => ( { ...current, title: "Renamed" } ) );
	assert.equal( renamed.items[ 0 ].title, "Renamed" );
	assert.equal( renamed.items[ 0 ].kind, "table" );
	assert.equal( withUpdatedTable( mixed, "y", ( c ) => ( { ...c, title: "No" } ) ).items[ 1 ].title, "y" );
	const settings = { title: "Wide", span: "full" as const, config: chart( "y" ).config };
	const updated  = withUpdatedChart( mixed, "y", settings );
	assert.deepEqual( updated.items[ 1 ], { kind: "chart", id: "y", ...settings } );
	assert.equal( withUpdatedChart( mixed, "x", settings ).items[ 0 ].title, "x" );
} );

test( "a duplicated table follows its original and duplicated views get new ids", () => {
	const mixed  = view( table( "a" ), chart( "b" ) );
	const copied = withDuplicatedTable( mixed, "a", "a-copy", "A copy" );
	assert.deepEqual( ids( copied ), [ "a", "a-copy", "b" ] );
	assert.equal( copied.items[ 1 ].title, "A copy" );
	assert.equal( withDuplicatedTable( mixed, "b", "x", "x" ), mixed );
	let counter  = 0;
	const fresh  = withNewItemIds( mixed.items, ( kind ) => `${ kind }-${ ++counter }` );
	assert.deepEqual(
		fresh.map( ( item ) => item.id ),
		[ "table-1", "chart-2" ]
	);
	assert.deepEqual( ids( mixed ), [ "a", "b" ] );
} );

test( "reconciling a view leaves charts alone and prunes tables", () => {
	const mixed            = view( table( "t" ), chart( "c" ) );
	const reconciled       = reconcileViewFields( mixed, new Map() );
	const [ pruned, same ] = reconciled.items;
	assert.ok( pruned.kind === "table" );
	assert.deepEqual( pruned.reviewFieldIds, [] );
	assert.equal( same, mixed.items[ 1 ] );
} );
