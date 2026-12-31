import assert from "node:assert/strict";
import { test } from "node:test";
import {
	parseDashboardConfig,
	serializeDashboardConfig,
	type DashboardCardsItem,
	type DashboardConfig,
} from "@/lib/dashboard/contracts";
import { splitByDatasets } from "@/features/dashboard/persistence/viewConfigStorage";
import { cardCoverage } from "@/lib/cards/cardCoverage";
import type { ChartDataset, ChartRecordsState } from "@/lib/charts/chartTypes";
import { ViewHistory } from "@/features/dashboard/controllers/viewHistory";

const row: DashboardCardsItem = {
	kind: "cards",
	id: "row",
	title: "Summary",
	span: "full",
	cards: [ { id: "one", name: "Count", datasetId: "gone", measure: { calc: "count" }, filters: [] } ],
};
const card                    = row.cards[ 0 ];
const view                    = { id: "v", name: "Overview", items: [ row ] };
const config: DashboardConfig = { version: 1, activeViewId: "v", views: [ view ] };

test( "only settings survive and unavailable card datasets remain repairable", () => {
	const extra     = {
		...row,
		cards: [ { ...card, name: " Count ", total: 99, token: "discard", records: [ 1 ] } ],
		provider: "discard",
	};
	const text      = serializeDashboardConfig( { ...config, views: [ { ...view, items: [ extra ] } ] } );
	assert.deepEqual( JSON.parse( text ), config );
	assert.deepEqual( splitByDatasets( config, [] ), { config, hiddenViews: [] } );
	const cards     = Array.from( { length: 6 }, ( _, index ) => ( { ...card, id: String( index ) } ) );
	const oversized = {
		...config,
		views: [
			{
				...view,
				items: [
					{ ...row, cards },
					{ ...row, id: "next" },
				],
			},
		],
	};
	assert.deepEqual( parseDashboardConfig( oversized, [] ), oversized );
} );

test( "reject malformed rows, duplicate identities, invalid measures and filters", () => {
	for ( const patch of [
		{ span: "half" },
		{ title: " " },
		{ id: "" },
		{ cards: [] },
		{ cards: [ card, card ] },
		{ cards: [ card, { ...card, id: " one " } ] },
	] ) {
		assert.equal(
			parseDashboardConfig( { ...config, views: [ { ...view, items: [ { ...row, ...patch } ] } ] } ),
			null
		);
	}
	for ( const patch of [
		{ id: "" },
		{ name: " " },
		{ name: "a".repeat( 41 ) },
		{ money: "out" },
		{ measure: { calc: "sum" } },
		{ filters: [ { fieldId: "topic", operator: "notIn", values: [] } ] },
	] ) {
		assert.equal(
			parseDashboardConfig( {
				...config,
				views: [ { ...view, items: [ { ...row, cards: [ { ...card, ...patch } ] } ] } ],
			} ),
			null
		);
	}
} );

test( "undo restores card settings without erasing the latest name", () => {
	const history = new ViewHistory();
	history.observe( { v: view }, 0 );
	history.edited( "v" );
	const next    = { ...view, items: [ { ...row, cards: [ { ...card, name: "New name", datasetId: "live" } ] } ] };
	history.observe( { v: next }, 2000 );
	assert.deepEqual( history.undo( next ), [ { ...row, cards: [ { ...card, name: "New name" } ] } ] );
} );

test( "inclusive ranges intersect and never claim Posted history from a Received prefix", () => {
	const dataset: ChartDataset                                  = {
		id: "gone",
		label: "Live",
		fields: [],
		filterFields: [],
		newestFirstBy: "received",
	};
	const state: Extract<ChartRecordsState, { status: "ready" }> = {
		status: "ready",
		records: [ { id: "one", values: { received: "2026-12-10", posted: "2026-12-25" } } ],
		extent: { stop: "cap", cursor: "more", sourcePartial: false },
	};
	const result                                                 = cardCoverage(
		{
			...card,
			filters: [
				{ fieldId: "received", operator: "pastDays", value: 30 },
				{ fieldId: "received", operator: "after", value: "2026-12-01" },
				{ fieldId: "received", operator: "before", value: "2026-12-10" },
			],
		},
		dataset,
		state,
		"2026-12-29"
	);
	assert.deepEqual( result.ranges, [ { label: "received", start: "2026-12-02", end: "2026-12-09" } ] );
	assert.equal( result.coverage.notReached, true );
	assert.equal(
		cardCoverage(
			{ ...card, filters: [ { fieldId: "posted", operator: "before", value: "2026-12-10" } ] },
			dataset,
			state,
			"2026-12-29"
		).coverage.notReached,
		false
	);
	assert.equal(
		cardCoverage(
			card,
			dataset,
			{ ...state, savedAt: "2026-12-10", extent: { stop: "end", cursor: null, sourcePartial: false } },
			"2026-12-29"
		).coverage.incomplete,
		true
	);
} );
