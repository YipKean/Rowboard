import assert from "node:assert/strict";
import { test } from "node:test";
import {
	DASHBOARD_CONFIG_VERSION,
	MAX_VIEW_ITEMS,
	type DashboardConfig,
	type DashboardTableItem,
	defaultDashboardConfig,
	defaultTableForDataset,
	fetchLimitFor,
	pageSizeFor,
	parseDashboardConfig,
	serializeDashboardConfig,
} from "@/lib/dashboard/contracts";
import {
	isDatasetDefinition,
	isDatasetPage,
	isDatasetRecord,
	type DatasetDefinition,
} from "@/lib/datasets/contracts";

function firstTable( config: DashboardConfig ): DashboardTableItem {
	const item = config.views[ 0 ].items[ 0 ];
	assert.equal( item.kind, "table" );
	return item as DashboardTableItem;
}

const dataset: DatasetDefinition = {
	id: "demo",
	label: "Demo records",
	recordId: "id",
	fields: [
		{ id: "id", label: "ID", type: "text" },
		{ id: "name", label: "Name", type: "text" },
		{ id: "count", label: "Count", type: "number" },
	],
	capabilities: {
		filters: { name: [ "contains" ] },
		sorting: [],
		details: true,
		pagination: true,
		refresh: true,
	},
};

test( "dataset contracts validate identities, field values, and unique pages", () => {
	assert.equal( isDatasetDefinition( dataset ), true );
	assert.equal( isDatasetRecord( { id: "one", name: "One", count: 1 }, dataset ), true );
	assert.equal( isDatasetRecord( { id: "one", name: null, count: null }, dataset ), true );
	assert.equal( isDatasetRecord( { id: "one", name: "One", count: "1" }, dataset ), false );
	assert.equal( isDatasetRecord( { id: "", name: "One", count: 1 }, dataset ), false );
	assert.equal(
		isDatasetPage(
			{
				records: [
					{ id: "one", name: "One", count: 1 },
					{ id: "two", name: "Two", count: 2 },
				],
				nextCursor: "older",
			},
			dataset
		),
		true
	);
	assert.equal(
		isDatasetPage(
			{
				records: [
					{ id: "one", name: "One", count: 1 },
					{ id: "one", name: "Duplicate", count: 2 },
				],
				nextCursor: null,
			},
			dataset
		),
		false
	);
} );

test( "view v1 round-trips supported sorts and validates their field and direction", () => {
	const sortable                             = { ...dataset, capabilities: { ...dataset.capabilities, sorting: [ "count" ] } };
	const config                               = defaultDashboardConfig( [ sortable ] );
	const table                                = firstTable( config );
	assert.equal( firstTable( parseDashboardConfig( config, [ sortable ] )! ).sort, undefined );
	const sort                                 = { fieldId: "count", direction: "descending" as const, records: [ "extra" ] };
	table.sort                                 = sort;
	const saved                                = JSON.parse( serializeDashboardConfig( config ) );
	assert.deepEqual( firstTable( parseDashboardConfig( saved, [ sortable ] )! ).sort, {
		fieldId: "count",
		direction: "descending",
	} );
	assert.equal( parseDashboardConfig( saved, [ dataset ] ), null );
	saved.views[ 0 ].items[ 0 ].sort.direction = "sideways";
	assert.equal( parseDashboardConfig( saved, [ sortable ] ), null );
} );

test( "saved configuration is bounded, source-aware, and credential-free", () => {
	const config    = defaultDashboardConfig( [ dataset, { ...dataset, id: "other", label: "Other" } ] );
	assert.equal( config.version, DASHBOARD_CONFIG_VERSION );
	assert.equal( config.views[ 0 ].items.length, 3 );
	assert.equal( firstTable( config ).visibleRows, 10 );
	assert.deepEqual(
		firstTable( config ).fields.map( ( field ) => field.fieldId ),
		[ "name", "count" ]
	);
	assert.equal( firstTable( config ).fields[ 1 ].width, 130 );
	const withExtra = { ...config, credential: "secret", records: [ { id: "private" } ] };
	const saved     = serializeDashboardConfig( withExtra as typeof config );
	assert.equal( saved.includes( "secret" ), false );
	assert.equal( saved.includes( "private" ), false );
	assert.ok(
		parseDashboardConfig( JSON.parse( saved ), [ dataset, { ...dataset, id: "other", label: "Other" } ] )
	);
	assert.equal(
		parseDashboardConfig(
			{
				...config,
				views: [ { ...config.views[ 0 ], items: [ { ...firstTable( config ), visibleRows: 4 } ] } ],
			},
			[ dataset, { ...dataset, id: "other", label: "Other" } ]
		),
		null
	);
} );

test( "records per page is optional, saved, and bounded from 1 to 100", () => {
	const datasets     = [ dataset, { ...dataset, id: "other", label: "Other" } ];
	const config       = defaultDashboardConfig( datasets );
	const table        = firstTable( config );
	assert.equal( table.pageSize, undefined );
	assert.equal( pageSizeFor( table ), 50 );
	assert.equal( fetchLimitFor( table ), 50 );
	assert.equal( fetchLimitFor( { ...table, pageSize: 1 } ), 50 );
	assert.equal( fetchLimitFor( { ...table, pageSize: 100 } ), 100 );
	const withPageSize = ( pageSize: unknown ) => ( {
		...config,
		views: [ { ...config.views[ 0 ], items: [ { ...table, pageSize } ] } ],
	} );
	for ( const pageSize of [ 1, 37, 100 ] ) {
		const saved = serializeDashboardConfig( withPageSize( pageSize ) as typeof config );
		assert.equal( firstTable( parseDashboardConfig( JSON.parse( saved ), datasets )! ).pageSize, pageSize );
	}
	for ( const pageSize of [ 0, 101, 2.5, "50", null ] ) {
		assert.equal( parseDashboardConfig( withPageSize( pageSize ), datasets ), null, String( pageSize ) );
	}
} );

test( "default tables omit record IDs and size short fields compactly", () => {
	const table = defaultTableForDataset(
		{
			...dataset,
			fields: [
				{ id: "id", label: "Record ID", type: "text" },
				{ id: "name", label: "Name", type: "text" },
				{ id: "region", label: "Region", type: "text" },
				{ id: "status", label: "Status", type: "text" },
				{ id: "updatedAt", label: "Updated", type: "date" },
				{ id: "notes", label: "Notes", type: "text" },
			],
		},
		"compact-demo"
	);

	assert.deepEqual(
		table.fields.map( ( field ) => field.fieldId ),
		[ "name", "region", "status", "updatedAt" ]
	);
	assert.deepEqual(
		table.fields.map( ( field ) => field.width ),
		[ 180, 120, 120, 150 ]
	);
} );

test( "saved views round-trip table review settings without storing review data", () => {
	const config                                                              = defaultDashboardConfig( [ dataset ] );
	const table                                                               = firstTable( config );
	assert.equal( firstTable( parseDashboardConfig( config, [ dataset ] )! ).detailsMode, undefined );
	table.detailsMode                                                         = "popout";
	table.reviewFieldIds                                                      = [ "review-project" ];
	table.reviewFieldOrder                                                    = [ "review-project", "review-next" ];
	table.mobileLayout                                                        = "summary";
	table.mobilePinnedFieldIds                                                = [ "name", "review-project" ];
	table.fields.find( ( field ) => field.fieldId === "count" )!.numberPrefix = "#";
	table.preFilters                                                          = [
		{
			id: "priorities",
			label: "Priorities",
			enabled: true,
			conditions: [
				{ fieldId: "name", operator: "contains", value: "North" },
				{ fieldId: "review-project", operator: "in", values: [ "Survey" ] },
				{ fieldId: "review-next", operator: "notEmpty" },
			],
		},
	];
	Object.assign( table.preFilters[ 0 ].conditions[ 0 ], { record: "raw source content" } );
	const saved                                                               = serializeDashboardConfig( config );
	assert.equal( saved.includes( "raw source content" ), false );
	const restored                                                            = parseDashboardConfig( JSON.parse( saved ), [ dataset ] );
	assert.deepEqual( restored?.views[ 0 ].items[ 0 ], JSON.parse( saved ).views[ 0 ].items[ 0 ] );
	assert.equal( firstTable( restored! ).mobileLayout, "summary" );
	assert.deepEqual( firstTable( restored! ).mobilePinnedFieldIds, [ "name", "review-project" ] );
	assert.equal( firstTable( restored! ).fields.find( ( field ) => field.fieldId === "count" )?.numberPrefix, "#" );
	table.preFilters[ 0 ].conditions[ 0 ].fieldId                             = "unavailable-source-field";
	assert.equal( parseDashboardConfig( config, [ dataset ] ), null );
} );

test( "mobile review settings validate layout, field order, and pin limits", () => {
	const config = defaultDashboardConfig( [ dataset ] );
	const table  = firstTable( config );
	const parse  = () => parseDashboardConfig( config, [ dataset ] );

	Object.assign( table, { mobileLayout: "compact" } );
	assert.equal( parse(), null );
	table.mobileLayout             = "detail";
	table.reviewFieldOrder         = [ "review-project", "review-project" ];
	assert.equal( parse(), null );
	table.reviewFieldOrder         = [ "review-project" ];
	table.mobilePinnedFieldIds     = [ "name", "name" ];
	assert.equal( parse(), null );
	table.mobilePinnedFieldIds     = [ "name", "id", "count", "review-project" ];
	assert.equal( parse(), null );
	table.mobilePinnedFieldIds     = [ "unknown-source-field" ];
	assert.equal( parse(), null );
	table.mobilePinnedFieldIds     = [];
	table.fields[ 0 ].numberPrefix = "$";
	assert.equal( parse(), null );
} );

const chart = {
	kind: "chart" as const,
	id: "chart-count",
	title: "Count by name",
	span: "half" as const,
	config: {
		datasetId: "demo",
		mode: "summary" as const,
		group: { fieldId: "name" },
		measure: { calc: "count" as const },
		groupAxis: "x" as const,
		filters: [],
	},
};

function withItems( ...items: unknown[] ) {
	const config = defaultDashboardConfig( [ dataset ] );
	return { ...config, views: [ { ...config.views[ 0 ], items } ] };
}

test( "a view holds an ordered mix of tables and charts and serializes items only", () => {
	const config    = defaultDashboardConfig( [ dataset ] );
	const [ first ] = config.views[ 0 ].items;
	const restored  = parseDashboardConfig( withItems( chart, first ), [ dataset ] );
	assert.deepEqual(
		restored?.views[ 0 ].items.map( ( item ) => [ item.kind, item.id ] ),
		[
			[ "chart", "chart-count" ],
			[ "table", first.id ],
		]
	);
	const saved     = JSON.parse( serializeDashboardConfig( restored! ) );
	assert.equal( "tables" in saved.views[ 0 ], false );
	assert.deepEqual( saved.views[ 0 ].items[ 0 ], chart );
	assert.ok( parseDashboardConfig( withItems( chart ), [ dataset ] ) );
} );

test( "legacy tables-only saves still load as table items", () => {
	const config             = defaultDashboardConfig( [ dataset ] );
	const legacy             = JSON.parse( serializeDashboardConfig( config ) );
	legacy.views[ 0 ].tables = legacy.views[ 0 ].items.map( ( table: Record<string, unknown> ) =>
		Object.fromEntries( Object.entries( table ).filter( ( [ key ] ) => key !== "kind" ) )
	);
	delete legacy.views[ 0 ].items;
	const restored           = parseDashboardConfig( legacy, [ dataset ] );
	assert.ok( restored );
	assert.deepEqual( restored, config );
	assert.equal( restored.views[ 0 ].items[ 0 ].kind, "table" );
} );

test( "a legacy view with more tables than the item cap still loads", () => {
	const config             = defaultDashboardConfig( [ dataset ] );
	const legacy             = JSON.parse( serializeDashboardConfig( config ) );
	const [ first ]          = legacy.views[ 0 ].items;
	delete first.kind;
	legacy.views[ 0 ].tables = Array.from( { length: MAX_VIEW_ITEMS + 1 }, ( _, index ) => ( {
		...first,
		id: `table-${ index }`,
	} ) );
	delete legacy.views[ 0 ].items;
	const restored           = parseDashboardConfig( legacy, [ dataset ] );
	assert.ok( restored );
	assert.equal( restored.views[ 0 ].items.length, MAX_VIEW_ITEMS + 1 );
} );

test( "a chart's dataset and fields are not checked on load, only its structure", () => {
	const orphan = {
		...chart,
		config: {
			...chart.config,
			datasetId: "deleted",
			group: { fieldId: "gone" },
			measure: { calc: "sum", fieldId: "also-gone" },
		},
	};
	assert.ok( parseDashboardConfig( withItems( orphan ), [ dataset ] ) );
	for ( const damaged of [
		{ ...chart, config: { ...chart.config, mode: "pie" } },
		{ ...chart, config: { ...chart.config, group: undefined } },
		{ ...chart, config: { ...chart.config, datasetId: "" } },
		{ ...chart, title: "  " },
		{ ...chart, span: "wide" },
		{ ...chart, kind: "map" },
	] ) {
		assert.equal( parseDashboardConfig( withItems( damaged ), [ dataset ] ), null, JSON.stringify( damaged ) );
	}
} );

test( "a view holds at least one item with unique ids across both kinds", () => {
	const [ table ] = defaultDashboardConfig( [ dataset ] ).views[ 0 ].items;
	assert.equal( parseDashboardConfig( withItems(), [ dataset ] ), null );
	const charts    = ( count: number ) =>
		Array.from( { length: count }, ( _, index ) => ( { ...chart, id: `chart-${ index }` } ) );
	// The item cap limits adding, not loading.
	assert.ok( parseDashboardConfig( withItems( ...charts( 9 ) ) ) );
	assert.equal( parseDashboardConfig( withItems( { ...chart, id: table.id }, table ) ), null );
} );
