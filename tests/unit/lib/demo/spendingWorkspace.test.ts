import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboardAdapters } from "@/app/sourceCatalogue";
import { spendingRecords } from "@/features/demo/spendingDemo";
import {
	defaultDashboardConfig,
	parseDashboardConfig,
	serializeDashboardConfig,
} from "@/lib/dashboard/contracts";
import {
	DEMO_CATEGORY_FIELD_ID,
	DEMO_CATEGORY_LIST_ID,
	startingDashboardConfig,
	withDemoCategories,
} from "@/lib/demo/spendingWorkspace";
import { emptyState, restoreState, serializeState, type ReviewState } from "@/lib/review/state";

const plain = dashboardAdapters( [] ).map( ( { dataset } ) => dataset );
const demo  = dashboardAdapters( [], undefined, [], true ).map( ( { dataset } ) => dataset );

test( "without a demo nothing about the first visit changes", () => {
	assert.deepEqual(
		plain.map( ( { id } ) => id ),
		[ "notifications", "demo-field-notes" ]
	);
	assert.deepEqual( startingDashboardConfig( plain ), defaultDashboardConfig( plain ) );
	const state = emptyState();
	assert.equal( withDemoCategories( state, plain ), state );
} );

test( "a demo opens on cards, a chart and a table of the spending records, and can save them", () => {
	const config = startingDashboardConfig( demo );
	const saved  = JSON.parse( serializeDashboardConfig( config ) );
	assert.deepEqual( parseDashboardConfig( saved, demo ), saved );
	assert.deepEqual(
		config.views[ 0 ].items.map( ( item ) => item.kind ),
		[ "cards", "chart", "table" ]
	);
} );

test( "every shop of the demo has exactly one category", () => {
	const rules = withDemoCategories( emptyState(), demo ).lookups[ 0 ].rules!;
	for ( const { merchant } of spendingRecords() ) {
		assert.equal(
			rules.filter( ( { keywords } ) => keywords.includes( String( merchant ) ) ).length,
			1,
			String( merchant )
		);
	}
} );

test( "the demo's categories can be saved, and then stay as the visitor made them", () => {
	const started  = withDemoCategories( emptyState(), demo );
	const restored = restoreState( serializeState( started ), demo );
	assert.deepEqual( restored.fields, started.fields );
	assert.deepEqual( restored.lookups, started.lookups );

	const edited        = { ...restored, lookups: [ { ...restored.lookups[ 0 ], values: [ "Coffee" ], rules: [] } ] };
	assert.equal( withDemoCategories( edited, demo ), edited );
	const withoutColumn = { ...restored, fields: [] };
	assert.equal( withDemoCategories( withoutColumn, demo ), withoutColumn );
} );

test( "a visitor's own Category list keeps its name beside the demo's", () => {
	const own: ReviewState = {
		...emptyState(),
		lookups: [ { id: "lookup-own", name: "category", values: [ "Mine" ] } ],
	};
	const both             = withDemoCategories( own, demo );
	assert.deepEqual(
		both.lookups.map( ( { id, name } ) => [ id, name ] ),
		[
			[ "lookup-own", "category" ],
			[ DEMO_CATEGORY_LIST_ID, "Category (demo)" ],
		]
	);
	assert.deepEqual( restoreState( serializeState( both ), demo ).fields, both.fields );
} );

test( "the demo's category column is only hidden once the server is no demo", () => {
	const review = restoreState( serializeState( withDemoCategories( emptyState(), demo ) ), plain );
	assert.deepEqual( review.fields, [] );
	assert.equal( review.hidden?.fields[ 0 ].id, DEMO_CATEGORY_FIELD_ID );
} );
