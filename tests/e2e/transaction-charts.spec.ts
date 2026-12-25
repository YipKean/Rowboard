import { test, expect, type Locator, type Page } from "@playwright/test";
import { calculateChart, MISSING_GROUP_LABEL } from "../../src/lib/charts/chartCalculations";
import type { ChartConfig, SummaryChartConfig } from "../../src/lib/charts/chartTypes";
import { datasetRecords } from "../../src/app/prototypes/transaction-review/chartDatasets";
import { prototypeChartDataset } from "../../src/app/prototypes/transaction-review/chartSchemas";
import {
	createDefaultState,
	restoreState,
	STORAGE_KEY,
	type PrototypeState,
} from "../../src/app/prototypes/transaction-review/model";
import type { ChartItem } from "../../src/app/prototypes/transaction-review/tableLayouts";

type BarData = { key: string | null; value: string | null; count: number };

async function openPrototype( page: Page, width = 1440, height = 1100 ) {
	await page.setViewportSize( { width, height } );
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
}

async function seed( page: Page, state: PrototypeState ) {
	await page.addInitScript(
		( { key, value } ) => {
			if ( !localStorage.getItem( key ) ) {
				localStorage.setItem( key, JSON.stringify( value ) );
			}
		},
		{ key: STORAGE_KEY, value: state }
	);
}

async function savedState( page: Page ) {
	return restoreState( await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY ) );
}

async function choose( page: Page, dialog: Locator, label: string, option: string ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function barData( scope: Locator ): Promise<BarData[]> {
	return scope
		.locator( "[data-chart-key]" )
		.evaluateAll( ( nodes ) =>
			nodes.map( ( node ) => ( {
				key: node.getAttribute( "data-chart-key" ),
				value: node.getAttribute( "data-chart-value" ),
				count: Number( node.getAttribute( "data-chart-count" ) ),
			} ) )
		);
}

// What the calculation says for a saved chart, in the shape barData reads.
function expectedBars( state: PrototypeState, config: ChartConfig ): BarData[] {
	const dataset = prototypeChartDataset( config.datasetId, state.categories );
	if ( !dataset ) {
		throw new Error( "Unknown chart dataset" );
	}
	const result  = calculateChart( datasetRecords( state, config.datasetId ), config, dataset );
	if ( result.status !== "ok" || result.mode !== "summary" ) {
		throw new Error( "Expected a summary result" );
	}
	return result.groups.map( ( group ) => ( {
		key: group.key,
		value: group.value === null ? "none" : String( group.value ),
		count: group.count,
	} ) );
}

function savedCharts( state: PrototypeState ) {
	return state.viewLayouts.daily.items.filter( ( item ): item is ChartItem => item.kind === "chart" );
}

function chartPanel( page: Page, title: string ) {
	return page
		.locator( "[data-chart-id]" )
		.filter( { has: page.getByRole( "heading", { name: title, exact: true } ) } );
}

async function orderOfItems( page: Page ) {
	return page
		.locator( "[data-table-id]" )
		.evaluateAll( ( nodes ) => nodes.map( ( node ) => node.getAttribute( "data-table-id" ) ) );
}

// A chart never needs to scroll when its groups fit at the minimum slot.
async function scrollersFit( scope: Locator ) {
	const sizes = await scope
		.locator( "[data-chart-scroll]" )
		.evaluateAll( ( nodes ) =>
			nodes.map( ( node ) => ( { scroll: node.scrollWidth, client: node.clientWidth } ) )
		);
	expect( sizes.length ).toBeGreaterThan( 0 );
	for ( const size of sizes ) {
		expect( size.scroll ).toBeLessThanOrEqual( size.client );
	}
}

const WEEK_TICKS = [ "21 Sep", "28 Sep", "5 Oct", "12 Oct", "19 Oct", "26 Oct", "2 Nov" ];

// The category-axis text of each slot: everything drawn in it except the
// value label and the gap marker's text.
async function tickLabels( scope: Locator ) {
	return scope.locator( "[data-chart-key]" ).evaluateAll( ( slots ) =>
		slots.map( ( slot ) =>
			[ ...slot.querySelectorAll( "text" ) ]
				.map( ( text ) => text.textContent ?? "" )
				.filter( ( text ) => !/^\d+(\.\d+)?$/.test( text ) && text !== "No value" )
				.join( " " )
		)
	);
}

async function pressTabUntil( page: Page, matches: ( label: string ) => boolean ) {
	for ( let attempt = 0; attempt < 14; attempt++ ) {
		await page.keyboard.press( "Tab" );
		const label = await page.evaluate( () => document.activeElement?.getAttribute( "aria-label" ) ?? "" );
		if ( matches( label ) ) {
			return label;
		}
	}
	throw new Error( "Tab never reached the expected bar" );
}

function summaryChart( id: string, overrides: Partial<SummaryChartConfig> = {} ): ChartItem {
	return {
		kind: "chart",
		id,
		title: `Chart ${ id }`,
		span: "half",
		config: {
			datasetId: "transactions",
			mode: "summary",
			group: { fieldId: "category" },
			measure: { calc: "sum", fieldId: "amount" },
			groupAxis: "x",
			filters: [],
			...overrides,
		},
	};
}

async function addTransactionsChart( page: Page ) {
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, dialog, "Dataset", "Transactions" );
	await choose( page, dialog, "X axis", "Category" );
	await choose( page, dialog, "Y axis", "Amount" );
	return dialog;
}

test( "a chart is built in a draft, inspected through its records, swapped and edited without side effects", async ( {
	page,
} ) => {
	test.setTimeout( 120_000 );
	await openPrototype( page, 1440, 950 );
	const addButton = page.getByRole( "button", { name: "Add chart", exact: true } );
	await addButton.click();
	const dialog    = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	const primary   = dialog.getByRole( "button", { name: "Add to view", exact: true } );
	await expect( primary ).toBeDisabled();
	await expect( dialog.getByText( "Choose a dataset." ) ).toBeVisible();

	// Cancel adds nothing and returns focus to Add chart.
	await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( dialog ).toHaveCount( 0 );
	await expect( addButton ).toBeFocused();
	await expect( page.locator( "[data-chart-id]" ) ).toHaveCount( 0 );

	await addButton.click();
	await choose( page, dialog, "Dataset", "Transactions" );
	await expect( dialog.getByText( "Choose the field to group by." ) ).toBeVisible();
	await choose( page, dialog, "X axis", "Category" );
	await expect( dialog.getByText( "Choose what to calculate." ) ).toBeVisible();
	await choose( page, dialog, "Y axis", "Amount" );
	await expect( primary ).toBeEnabled();

	const preview                           = dialog.getByRole( "region", { name: "Preview" } );
	const defaults                          = createDefaultState();
	const previewConfig: SummaryChartConfig = {
		datasetId: "transactions",
		mode: "summary",
		group: { fieldId: "category" },
		measure: { calc: "sum", fieldId: "amount" },
		groupAxis: "x",
		filters: [],
	};
	const bars                              = await barData( preview );
	expect( bars ).toHaveLength( 5 );
	expect( bars ).toEqual( expectedBars( defaults, previewConfig ) );
	await scrollersFit( preview );
	await expect( preview.getByText( "(Missing)", { exact: true } ).first() ).toBeVisible();
	await expect( preview.getByText( "12 records match" ) ).toBeVisible();

	await primary.click();
	await expect( dialog ).toHaveCount( 0 );
	const title     = "Sum of Amount by Category";
	const panel     = chartPanel( page, title );
	await expect( panel ).toHaveCount( 1 );
	await expect( page.getByRole( "button", { name: `Expand ${ title }`, exact: true } ) ).toBeFocused();
	await expect( panel.getByRole( "img", { name: new RegExp( `^${ title }` ) } ) ).toBeVisible();
	await scrollersFit( panel );
	const panelBox  = await panel.boundingBox();
	const lastBar   = await panel.locator( "[data-chart-key]" ).last().boundingBox();
	expect( lastBar!.x + lastBar!.width ).toBeLessThanOrEqual( panelBox!.x + panelBox!.width );
	const saved     = await savedState( page );
	const [ chart ] = savedCharts( saved );
	expect( chart.span ).toBe( "half" );
	expect( chart.title ).toBe( title );
	expect( chart.config ).toEqual( previewConfig );
	expect( await barData( panel ) ).toEqual( expectedBars( saved, chart.config ) );

	// Expand, reach a bar by keyboard, and open the records behind it.
	await panel.getByRole( "button", { name: `Expand ${ title }`, exact: true } ).click();
	const expanded = page.getByRole( "dialog", { name: title, exact: true } );
	await expect( expanded ).toBeVisible();
	const focused  = await pressTabUntil( page, ( label ) => label.startsWith( "Petrol:" ) );
	expect( focused ).toBe( "Petrol: Sum of Amount RM 204.20, 3 records" );
	const petrol   = expanded.getByRole( "button", { name: /^Petrol:/ } );
	await expect( petrol ).toBeFocused();
	await page.keyboard.press( "Enter" );
	await expect( petrol ).toHaveAttribute( "aria-pressed", "true" );
	const records  = expanded.locator( "[data-chart-records]" );
	await expect( expanded.getByRole( "heading", { name: "Petrol · 3 records" } ) ).toBeFocused();
	await expect( records.getByText( "3 of 3 have a usable Amount" ) ).toBeVisible();
	await expect( records.locator( "tbody tr" ) ).toHaveCount( 3 );
	await expect( records.getByRole( "cell", { name: "RM 86.40", exact: true } ) ).toBeVisible();
	await records.getByRole( "button", { name: "Close records", exact: true } ).click();
	await expect( records ).toHaveCount( 0 );
	await expect( petrol ).toBeFocused();

	// Every bar opens exactly the records it was built from, even with no usable value.
	for ( const bar of await barData( expanded ) ) {
		await expanded.locator( `[data-chart-key="${ bar.key }"]` ).click();
		await expect( records.locator( "tbody tr" ) ).toHaveCount( bar.count );
	}
	// The last bar clicked above is the Missing group, so its records are open;
	// pressing the bar again closes them.
	await expect( records ).toHaveCount( 1 );
	await expect( records.getByRole( "heading", { name: `${ MISSING_GROUP_LABEL } · 5 records` } ) ).toBeVisible();
	await expect( records.getByText( "Missing", { exact: true } ).first() ).toBeAttached();
	const missingBar = expanded.getByRole( "button", { name: /^\(Missing\):/ } );
	await missingBar.focus();
	await page.keyboard.press( "Space" );
	await expect( records ).toHaveCount( 0 );
	await expect( missingBar ).toHaveAttribute( "aria-pressed", "false" );
	await page.keyboard.press( "Escape" );
	await expect( expanded ).toHaveCount( 0 );
	await expect( panel.getByRole( "button", { name: `Expand ${ title }`, exact: true } ) ).toBeFocused();

	// Swapping the axes moves each field with its role; the numbers do not change.
	const before            = await barData( panel );
	await panel.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	const editor            = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await expect( editor.getByRole( "button", { name: "X axis: Category" } ) ).toBeVisible();
	await editor.getByRole( "button", { name: "Swap axes", exact: true } ).click();
	await expect( editor.getByRole( "button", { name: "X axis: Amount" } ) ).toBeVisible();
	await expect( editor.getByRole( "button", { name: "Y axis: Category" } ) ).toBeVisible();
	const swappedPreview    = editor.getByRole( "region", { name: "Preview" } );
	expect( await barData( swappedPreview ) ).toEqual( before );
	await editor.getByRole( "button", { name: "Save chart", exact: true } ).click();
	await expect( editor ).toHaveCount( 0 );
	await expect( panel.getByRole( "button", { name: "Edit chart", exact: true } ) ).toBeFocused();
	expect( await barData( panel ) ).toEqual( before );
	const slots             = panel.locator( "[data-chart-key]" );
	const [ first, second ] = [ await slots.nth( 0 ).boundingBox(), await slots.nth( 1 ).boundingBox() ];
	expect( Math.abs( first!.x - second!.x ) ).toBeLessThan( 1 );
	expect( second!.y ).toBeGreaterThan( first!.y );
	const swapped           = savedCharts( await savedState( page ) )[ 0 ];
	expect( swapped.config.mode === "summary" && swapped.config.groupAxis ).toBe( "y" );
	await panel.getByRole( "button", { name: `Expand ${ title }`, exact: true } ).click();
	await expanded.getByRole( "button", { name: /^Petrol:/ } ).click();
	await expect( records.locator( "tbody tr" ) ).toHaveCount( 3 );
	await expect( expanded.getByRole( "button", { name: /^Petrol:/ } ) ).toHaveAttribute(
		"aria-label",
		"Petrol: Sum of Amount RM 204.20, 3 records"
	);
	await page.keyboard.press( "Escape" );

	// Changing the dataset in the draft and cancelling leaves the saved chart alone.
	const savedBefore = await page.evaluate( ( key ) => localStorage.getItem( key ), STORAGE_KEY );
	await panel.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	await choose( page, editor, "Dataset", "Temperature readings" );
	await expect( editor.getByRole( "button", { name: /^X axis: Choose a calculation/ } ) ).toBeVisible();
	await expect( editor.getByRole( "button", { name: "Save chart", exact: true } ) ).toBeDisabled();
	await editor.getByRole( "button", { name: "Cancel", exact: true } ).click();
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), STORAGE_KEY ) ).toBe( savedBefore );
	expect( await barData( panel ) ).toEqual( before );
	await panel.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	await expect( editor.getByRole( "button", { name: "Dataset: Transactions" } ) ).toBeVisible();
	await expect( editor.getByRole( "button", { name: "X axis: Amount" } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( editor ).toHaveCount( 0 );
	await expect( panel.getByRole( "button", { name: "Edit chart", exact: true } ) ).toBeFocused();
} );

test( "a temperature chart shows a gap for unusable weeks and an empty week for missing ones", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await openPrototype( page, 1440, 950 );
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const dialog  = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, dialog, "Dataset", "Temperature readings" );
	await choose( page, dialog, "X axis", "Reading date" );
	await choose( page, dialog, "Y axis", "Temperature (°C)" );
	await choose( page, dialog, "Calculation", "Average" );
	await choose( page, dialog, "Grouping", "Interval" );
	await choose( page, dialog, "Interval unit", "Week" );
	const size    = dialog.getByLabel( "Interval size", { exact: true } );
	await size.fill( "0" );
	await expect( dialog.getByText( "Enter a valid interval size." ).first() ).toBeVisible();
	await expect( dialog.getByRole( "button", { name: "Add to view", exact: true } ) ).toBeDisabled();
	await size.fill( "1" );
	const preview = dialog.getByRole( "region", { name: "Preview" } );
	await expect( preview.locator( "[data-chart-key]" ) ).toHaveCount( 7 );
	await expect( preview.locator( "[data-chart-key] title" ).nth( 3 ) ).toHaveText(
		"Week of 2026-10-12: Average of Temperature (°C) No value, 4 records"
	);
	await expect( preview.locator( "svg text", { hasText: /^No value$/ } ) ).toHaveCount( 2 );

	// Daily buckets still fit under the limit.
	await choose( page, dialog, "Interval unit", "Day" );
	await expect( preview.locator( "[data-chart-key]" ) ).toHaveCount( 45 );
	await choose( page, dialog, "Interval unit", "Week" );
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();

	const title       = "Average of Temperature (°C) by Reading date";
	const panel       = chartPanel( page, title );
	await expect( panel ).toHaveCount( 1 );
	const saved       = await savedState( page );
	const [ chart ]   = savedCharts( saved );
	expect( await barData( panel ) ).toEqual( expectedBars( saved, chart.config ) );
	// One number format per chart: every averaged label has two decimals.
	const valueLabels = ( await panel.locator( "[data-chart-key] text" ).allTextContents() ).filter( ( text ) =>
		/^\d+(\.\d+)?$/.test( text )
	);
	expect( valueLabels.length ).toBeGreaterThanOrEqual( 5 );
	for ( const text of valueLabels ) {
		expect( text ).toMatch( /^\d+\.\d{2}$/ );
	}
	expect( valueLabels ).toContain( "31.20" );
	// Weeks read as the Monday they start on: seven distinct, untruncated ticks.
	const ticks       = await tickLabels( panel );
	expect( ticks ).toEqual( WEEK_TICKS );
	expect( new Set( ticks ).size ).toBe( 7 );
	await expect( panel.locator( "svg text", { hasText: "Reading date (1 week, from Monday)" } ) ).toHaveCount( 1 );

	await panel.getByRole( "button", { name: `Expand ${ title }`, exact: true } ).click();
	const expanded = page.getByRole( "dialog", { name: title, exact: true } );
	const records  = expanded.locator( "[data-chart-records]" );
	await expanded.getByRole( "button", { name: /^Week of 2026-10-12:/ } ).click();
	await expect( records.getByText( "0 of 4 have a usable Temperature (°C)" ) ).toBeVisible();
	await expect( records.locator( "tbody tr" ) ).toHaveCount( 4 );
	await expect( records.getByRole( "heading", { name: "Week of 2026-10-12 · 4 records" } ) ).toBeVisible();
	await expanded.getByRole( "button", { name: /^Week of 2026-10-19:/ } ).click();
	await expect( records.getByText( "No records in this interval." ) ).toBeVisible();
	await expect( records.locator( "tbody tr" ) ).toHaveCount( 0 );
	await expect( records.getByText( /have a usable/ ) ).toHaveCount( 0 );
	await expanded.getByRole( "button", { name: /^Week of 2026-10-05:/ } ).click();
	await expect( records.getByText( "7 of 7 have a usable Temperature (°C)" ) ).toBeVisible();
} );

test( "charts keep their own filters and are not moved by table filter tabs", async ( { page } ) => {
	test.setTimeout( 120_000 );
	const state                              = createDefaultState();
	state.viewLayouts.daily.items.push( summaryChart( "all" ) );
	state.viewLayouts.daily.items[ 1 ].title = "All spending";
	await seed( page, state );
	await openPrototype( page );

	const dialog = await addTransactionsChart( page );
	await dialog.getByRole( "button", { name: "Add filter", exact: true } ).click();
	await choose( page, dialog, "Filter 1 field", "Amount" );
	await choose( page, dialog, "Filter 1 operator", ">=" );
	await dialog.getByLabel( "Filter 1 value", { exact: true } ).fill( "40" );
	await dialog.getByLabel( "Chart title", { exact: true } ).fill( "Large spending" );
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();

	const all                      = chartPanel( page, "All spending" );
	const large                    = chartPanel( page, "Large spending" );
	const saved                    = await savedState( page );
	const [ allChart, largeChart ] = savedCharts( saved );
	const allBars                  = await barData( all );
	const largeBars                = await barData( large );
	expect( allBars ).toEqual( expectedBars( saved, allChart.config ) );
	expect( largeBars ).toEqual( expectedBars( saved, largeChart.config ) );
	expect( largeBars ).not.toEqual( allBars );
	expect( largeChart.config.filters ).toEqual( [ { fieldId: "amount", operator: ">=", value: 40 } ] );
	await expect( large.getByText( "5 records match" ) ).toBeVisible();
	await expect( all.getByText( "12 records match" ) ).toBeVisible();

	// A table's filter tab, page and settings never reach the charts.
	const table = page.locator( '[data-table-id="daily"]' );
	await table.getByRole( "tab", { name: /^Needs review/ } ).click();
	await expect( table.getByRole( "tab", { name: /^Needs review/ } ) ).toHaveAttribute( "aria-selected", "true" );
	expect( await barData( all ) ).toEqual( allBars );
	expect( await barData( large ) ).toEqual( largeBars );

	// Editing one chart leaves the other untouched.
	await large.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	const editor = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await editor.getByRole( "button", { name: "Remove filter 1", exact: true } ).click();
	await editor.getByRole( "button", { name: "Save chart", exact: true } ).click();
	expect( await barData( large ) ).toEqual( allBars );
	expect( await barData( all ) ).toEqual( allBars );
} );

test( "an interval that would make too many groups is explained instead of drawn", async ( { page } ) => {
	await openPrototype( page );
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const dialog  = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, dialog, "Dataset", "Transactions" );
	await choose( page, dialog, "X axis", "Amount" );
	await choose( page, dialog, "Y axis", "Count records" );
	await choose( page, dialog, "Grouping", "Interval" );
	const size    = dialog.getByLabel( "Interval size", { exact: true } );
	await size.fill( "0.1" );
	const preview = dialog.getByRole( "region", { name: "Preview" } );
	await expect(
		preview.getByText(
			"This interval would create 780 groups; the limit is 200. Choose a larger interval."
		)
	).toBeVisible();
	await expect( preview.locator( "[data-chart-key]" ) ).toHaveCount( 0 );
	await size.fill( "25" );
	await expect( preview.locator( "[data-chart-key]" ) ).toHaveCount( 4 );
	await expect( preview.locator( "[data-chart-key] title" ).nth( 3 ) ).toHaveText(
		"[75, 100): Count of records 2, 2 records"
	);
} );

test( "individual records plot as points with merged overlaps and a note for omitted records", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await openPrototype( page );
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const dialog   = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, dialog, "Dataset", "Transactions" );
	await choose( page, dialog, "Display", "Individual records (points)" );
	await choose( page, dialog, "X axis", "Category" );
	await choose( page, dialog, "Y axis", "Amount" );
	const preview  = dialog.getByRole( "region", { name: "Preview" } );
	await expect( preview.getByText( "5 records not shown: missing X or Y value" ) ).toBeVisible();
	await expect( preview.locator( "[data-chart-key]" ) ).toHaveCount( 7 );
	await dialog.getByRole( "button", { name: "Swap axes", exact: true } ).click();
	await expect( dialog.getByRole( "button", { name: "X axis: Amount" } ) ).toBeVisible();
	await dialog.getByLabel( "Chart title", { exact: true } ).fill( "Amount against category" );
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	const panel    = chartPanel( page, "Amount against category" );
	await expect( panel.locator( "[data-chart-key]" ) ).toHaveCount( 7 );
	await panel.getByRole( "button", { name: "Expand Amount against category", exact: true } ).click();
	const expanded = page.getByRole( "dialog", { name: "Amount against category", exact: true } );
	await expanded.locator( "[data-chart-key]" ).first().click();
	await expect( expanded.locator( "[data-chart-records] tbody tr" ).first() ).toBeVisible();
} );

test( "views can hold charts alone, keep their order and widths after reload, and cap at eight items", async ( {
	page,
} ) => {
	test.setTimeout( 120_000 );
	page.on( "dialog", ( dialog ) => dialog.accept() );
	const state                             = createDefaultState();
	state.viewLayouts.daily.items.push( summaryChart( "first" ), summaryChart( "second", { groupAxis: "y" } ) );
	state.viewLayouts.daily.items[ 0 ].span = "half";
	state.viewLayouts.daily.items[ 2 ].span = "full";
	await seed( page, state );
	await openPrototype( page );
	await expect.poll( () => orderOfItems( page ) ).toEqual( [ "daily", "first", "second" ] );

	// A chart moves across a table with the shared grip.
	const handle = page.getByRole( "button", { name: "Reorder Chart first", exact: true } );
	await handle.focus();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowLeft" );
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Chart first over position 1 of 3." } )
	).toBeVisible();
	await page.keyboard.press( "Space" );
	await expect.poll( () => orderOfItems( page ) ).toEqual( [ "first", "daily", "second" ] );
	await expect( handle ).toBeFocused();

	// Remove the table: charts remain, and the last item cannot be removed.
	await page
		.locator( '[data-table-id="daily"]' )
		.getByRole( "button", { name: "Edit table", exact: true } )
		.click();
	await page
		.getByRole( "dialog", { name: "Edit table", exact: true } )
		.getByRole( "button", { name: "Remove table", exact: true } )
		.click();
	await expect.poll( () => orderOfItems( page ) ).toEqual( [ "first", "second" ] );
	await expect( page.getByRole( "button", { name: "Add table", exact: true } ) ).toBeFocused();
	await expect( page.getByRole( "table" ) ).toHaveCount( 0 );
	await chartPanel( page, "Chart first" ).getByRole( "button", { name: "Edit chart", exact: true } ).click();
	const editor = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await editor.getByRole( "button", { name: "Remove chart", exact: true } ).click();
	await expect.poll( () => orderOfItems( page ) ).toEqual( [ "second" ] );
	await expect( page.getByRole( "button", { name: "Add chart", exact: true } ) ).toBeFocused();
	await page.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	await expect( editor.getByRole( "button", { name: "Remove chart", exact: true } ) ).toHaveCount( 0 );
	await page.keyboard.press( "Escape" );

	// Add tables and charts up to the limit.
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect.poll( async () => ( await orderOfItems( page ) ).length ).toBe( 2 );
	const saved = await savedState( page );
	expect( saved.viewLayouts.daily.items.map( ( item ) => item.kind ) ).toEqual( [ "chart", "table" ] );
	expect( new Set( saved.viewLayouts.daily.items.map( ( item ) => item.id ) ).size ).toBe( 2 );
	expect( saved.visibility.daily ).toBeUndefined();
	for ( let count = 2; count < 8; count++ ) {
		await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	}
	await expect.poll( async () => ( await orderOfItems( page ) ).length ).toBe( 8 );
	await expect( page.getByRole( "button", { name: "Add table", exact: true } ) ).toBeDisabled();
	await expect( page.getByRole( "button", { name: "Add chart", exact: true } ) ).toBeDisabled();

	// Reload: order, widths and saved settings return with nothing open.
	const order        = await orderOfItems( page );
	const beforeReload = await savedState( page );
	await page.reload();
	await expect.poll( () => orderOfItems( page ) ).toEqual( order );
	await expect( page.locator( "dialog[open]" ) ).toHaveCount( 0 );
	await expect( chartPanel( page, "Chart second" ) ).toHaveCount( 1 );
	await expect( page.locator( '[data-table-id="second"]' ) ).toHaveAttribute( "data-span", "full" );
	const reloaded     = await savedState( page );
	expect( reloaded ).toEqual( beforeReload );
	const [ chart ]    = savedCharts( reloaded );
	expect( await barData( chartPanel( page, "Chart second" ) ) ).toEqual( expectedBars( reloaded, chart.config ) );
} );

test( "the chart editor, expanded chart and records stay inside a 390px screen", async ( { page } ) => {
	test.setTimeout( 90_000 );
	const state      = createDefaultState();
	state.viewLayouts.daily.items.push( summaryChart( "narrow", { groupAxis: "y" } ) );
	await seed( page, state );
	await openPrototype( page, 390, 844 );
	const noOverflow = async () => expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 390 );
	await noOverflow();
	const panel      = chartPanel( page, "Chart narrow" );
	await expect( panel ).toBeVisible();
	const box        = await panel.boundingBox();
	expect( box!.x + box!.width ).toBeLessThanOrEqual( 390 );

	await panel.getByRole( "button", { name: "Expand Chart narrow", exact: true } ).click();
	const expanded  = page.getByRole( "dialog", { name: "Chart narrow", exact: true } );
	await expect( expanded ).toBeVisible();
	const dialogBox = await expanded.boundingBox();
	expect( dialogBox!.width ).toBe( 390 );
	expect( dialogBox!.height ).toBeGreaterThan( 800 );
	await expanded.getByRole( "button", { name: /^Petrol:/ } ).click();
	const records   = expanded.locator( "[data-chart-records]" );
	await expect( records.locator( "tbody tr" ) ).toHaveCount( 3 );
	await expect( records.getByRole( "button", { name: "Close records", exact: true } ) ).toBeVisible();
	await noOverflow();
	const scrolls   = await records.locator( "table" ).evaluate( ( table ) => {
		const scroller = table.parentElement!;
		return { inner: scroller.scrollWidth, outer: scroller.clientWidth };
	} );
	expect( scrolls.outer ).toBeLessThanOrEqual( 390 );
	expect( scrolls.inner ).toBeGreaterThan( scrolls.outer );
	await records.getByRole( "button", { name: "Close records", exact: true } ).click();
	await expect( expanded.getByRole( "button", { name: /^Petrol:/ } ) ).toBeFocused();
	await page.keyboard.press( "Escape" );

	await panel.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	const editor    = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await expect( editor.getByRole( "region", { name: "Preview" } ) ).toBeVisible();
	await noOverflow();
	const editorBox = await editor.boundingBox();
	expect( editorBox!.width ).toBe( 390 );
	await editor.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await noOverflow();
} );

test( "at 375px a horizontal chart's longest bar fills most of its plot", async ( { page } ) => {
	test.setTimeout( 60_000 );
	const state    = createDefaultState();
	state.viewLayouts.daily.items.push( summaryChart( "wide", { groupAxis: "y" } ) );
	await seed( page, state );
	await openPrototype( page, 375, 812 );
	const panel    = chartPanel( page, "Chart wide" );
	await expect( panel ).toBeVisible();
	const measured = await panel.evaluate( ( root ) => {
		const svg     = root.querySelector( "svg[role=img]" )!;
		const columns = [ ...svg.querySelectorAll( "line" ) ]
			.filter( ( line ) => line.getAttribute( "x1" ) === line.getAttribute( "x2" ) )
			.map( ( line ) => Number( line.getAttribute( "x1" ) ) );
		const petrol  = [ ...svg.querySelectorAll( "[data-chart-key]" ) ].find( ( group ) =>
			group.querySelector( "title" )?.textContent?.startsWith( "Petrol:" )
		);
		const bar     = petrol!.querySelector( "path" )!.getBoundingClientRect();
		return { plot: Math.max( ...columns ) - Math.min( ...columns ), bar: bar.width };
	} );
	expect( measured.bar / measured.plot ).toBeGreaterThanOrEqual( 0.7 );
	await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 375 );
} );

test( "a sideways-scrolling plot keeps its value axis in view", async ( { page } ) => {
	test.setTimeout( 60_000 );
	const state    = createDefaultState();
	state.viewLayouts.daily.items.push(
		summaryChart( "weekly", {
			datasetId: "temperature",
			group: { fieldId: "recordedOn", interval: { size: 1, unit: "week" } },
			measure: { calc: "average", fieldId: "temperature" },
		} )
	);
	await seed( page, state );
	await openPrototype( page, 375, 812 );
	await chartPanel( page, "Chart weekly" )
		.getByRole( "button", { name: "Expand Chart weekly", exact: true } )
		.click();
	const expanded = page.getByRole( "dialog", { name: "Chart weekly", exact: true } );
	const axis     = expanded.locator( "[data-chart-axis]" );
	const scroller = expanded.locator( "[data-chart-scroll]" );
	await expect( axis ).toBeVisible();
	expect( await tickLabels( expanded ) ).toEqual( WEEK_TICKS );
	const before   = await axis.boundingBox();
	const scrolled = await scroller.evaluate( ( node ) => {
		node.scrollLeft = node.scrollWidth;
		return { scroll: node.scrollWidth, client: node.clientWidth, left: node.scrollLeft };
	} );
	expect( scrolled.scroll ).toBeGreaterThan( scrolled.client );
	expect( scrolled.left ).toBeGreaterThan( 0 );
	// Only the horizontal position matters; the sheet may still be settling
	// vertically as it opens.
	const after    = await axis.boundingBox();
	expect( [ after!.x, after!.width ] ).toEqual( [ before!.x, before!.width ] );
	await expect( axis ).toBeInViewport();
	await expect( axis.locator( "text", { hasText: "Average of Temperature (°C)" } ) ).toBeVisible();
	await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 375 );
} );
