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
	canAddCardsRow,
	canAddItem,
	canRemoveItem,
	chartItems,
	cardsItems,
	tableItems,
	withAddedItem,
	withAddedCardsRow,
	withAddedSummaryCard,
	withDuplicatedTable,
	withMovedItem,
	withMovedSummaryCard,
	withNewItemIds,
	withReorderedItem,
	withReorderedSummaryCard,
	withUpdatedChart,
	withUpdatedTable,
	withoutSummaryCard,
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

function card( id: string ) {
	return { id, name: id, datasetId: "demo", measure: { calc: "count" as const }, filters: [] };
}

function cardsRow( id: string, cards = [ card( `${ id }-1` ) ] ) {
	return { kind: "cards" as const, id, title: "Summary cards", span: "full" as const, cards };
}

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

test( "summary cards keep one row, cap at five, and remove the final row only when the view stays nonempty", () => {
	const start     = view( table( "t" ) );
	const row       = cardsRow( "cards" );
	assert.equal( canAddCardsRow( start ), true );
	const added     = withAddedCardsRow( start, row );
	assert.deepEqual(
		cardsItems( added ).map( ( item ) => item.id ),
		[ "cards" ]
	);
	assert.equal( withAddedCardsRow( added, cardsRow( "extra" ) ), added );
	let full        = added;
	for ( let index = 2; index <= 5; index++ ) {
		full = withAddedSummaryCard( full, "cards", card( `cards-${ index }` ) );
	}
	const fullRow   = cardsItems( full )[ 0 ];
	assert.equal( fullRow.cards.length, 5 );
	assert.equal( withAddedSummaryCard( full, "cards", card( "six" ) ), full );
	const reordered = withReorderedSummaryCard( full, "cards", "cards-5", "cards-1" );
	assert.equal( cardsItems( reordered )[ 0 ].cards[ 0 ].id, "cards-5" );
	assert.equal( withMovedSummaryCard( full, "cards", "cards-1", -1 ), full );
	assert.equal( cardsItems( withoutSummaryCard( full, "cards", "cards-2" ) )[ 0 ].cards.length, 4 );
	assert.equal( withoutSummaryCard( view( cardsRow( "only" ) ), "only", "only-1" ).items.length, 1 );
	assert.equal( withoutSummaryCard( view( table( "t" ), cardsRow( "only" ) ), "only", "only-1" ).items.length, 1 );
} );

test( "adding an item guards malformed or duplicate cards rows and duplicated views renew nested ids", () => {
	const emptyCards = cardsRow( "empty", [] );
	const start      = view( table( "t" ) );
	assert.equal( withAddedItem( start, emptyCards ), start );
	const existing   = view( cardsRow( "cards" ) );
	assert.equal( withAddedItem( existing, cardsRow( "cards" ) ), existing );
	let counter      = 0;
	const copied     = withNewItemIds(
		[ cardsRow( "cards", [ card( "a" ), card( "b" ) ] ) ],
		( kind ) => `${ kind }-${ ++counter }`
	);
	assert.deepEqual(
		copied[ 0 ].kind === "cards" ? [ copied[ 0 ].id, ...copied[ 0 ].cards.map( ( item ) => item.id ) ] : [],
		[ "cards-1", "card-2", "card-3" ]
	);
} );

test( "reconciling a view leaves charts and cards alone and prunes tables", () => {
	const row                     = {
		kind: "cards" as const,
		id: "row",
		title: "Summary",
		span: "full" as const,
		cards: [
			{ id: "card", name: "Count", datasetId: "d", measure: { calc: "count" as const }, filters: [] },
		],
	};
	const mixed                   = view( table( "t" ), chart( "c" ), row );
	const reconciled              = reconcileViewFields( mixed, new Map() );
	const [ pruned, same, cards ] = reconciled.items;
	assert.ok( pruned.kind === "table" );
	assert.deepEqual( pruned.reviewFieldIds, [] );
	assert.equal( same, mixed.items[ 1 ] );
	assert.equal( cards, row );
} );
