import { test, expect, type Locator, type Page } from "@playwright/test";
import { build } from "esbuild";
import { addFromMenu } from "../support/addMenu";
import { MIN_TARGET } from "../support/targetSize";

const VIEW_KEY = "general-data-dashboard.view-config.v1";
const TITLE    = "Count of records by Status";

async function choose( page: Page, dialog: Locator, label: string, option: string ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function itemOrder( page: Page ) {
	return page
		.locator( "[data-table-id]" )
		.evaluateAll( ( nodes ) => nodes.map( ( node ) => node.getAttribute( "data-table-id" ) ) );
}

function chartPanel( page: Page ) {
	return page
		.locator( "[data-chart-id]" )
		.filter( { has: page.getByRole( "heading", { name: TITLE, exact: true } ) } );
}

async function addStatusChart( page: Page, groupAxis: "x" | "y" = "x" ) {
	await addFromMenu( page, "Chart" );
	const dialog = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, dialog, "Dataset", "Field notes (demo)" );
	await choose( page, dialog, "X axis", "Status" );
	await choose( page, dialog, "Y axis", "Count records" );
	if ( groupAxis === "y" ) {
		await dialog.getByRole( "button", { name: "Swap axes", exact: true } ).click();
	}
	await expect( dialog.locator( "[data-chart-key]" ).first() ).toBeVisible();
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await expect( dialog ).toHaveCount( 0 );
}

test( "the first chart render after widening demand or reconnecting is loading", async ( { page } ) => {
	const bundle  = await build( {
		entryPoints: [ "tests/support/chartReadFixture.tsx" ],
		bundle: true,
		write: false,
		jsx: "automatic",
		define: { "process.env.NODE_ENV": '"production"' },
	} );
	await page.route( "**/__chart-fixture/index.html", ( route ) =>
		route.fulfill( { contentType: "text/html", body: "<!doctype html><body>" } )
	);
	await page.route( "**/__chart-fixture/records?**", ( route ) => {
		const params  = new URL( route.request().url() ).searchParams;
		const head    = !params.get( "cursor" );
		const records = head
			? [
					{ receiptId: "1", receivedAt: "2027-01-04T00:00:00Z" },
					{ receiptId: "2", receivedAt: "2026-12-31T00:00:00Z" },
				]
			: [ { receiptId: "3", receivedAt: "2026-12-30T00:00:00Z" } ];
		return route.fulfill( { json: { records, nextCursor: head ? "more" : null } } );
	} );
	await page.goto( "/__chart-fixture/index.html" );
	await page.addScriptTag( { content: bundle.outputFiles[ 0 ].text } );
	const log     = page.getByTestId( "chart-commits" );
	await expect( log ).toContainText( "narrow:ready:boundary:2" );
	await page.getByRole( "button", { name: "Widen demand" } ).click();
	await expect( log ).toContainText( "wide:ready:end:3" );
	await page.getByRole( "button", { name: "Reconnect" } ).click();
	await expect( log ).toContainText( "reconnected:ready:end:3" );
	const commits = ( await log.textContent() )?.split( "\n" ) ?? [];
	expect( commits.find( ( commit ) => commit.startsWith( "wide:" ) ) ).toBe( "wide:loading" );
	expect( commits.find( ( commit ) => commit.startsWith( "reconnected:" ) ) ).toBe( "reconnected:loading" );
} );

test( "a chart is added, saved with the view, drilled into and reordered past a table", async ( { page } ) => {
	test.setTimeout( 120_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await expect( page.locator( "[data-table-id]" ) ).toHaveCount( 3 );

	await addStatusChart( page );
	const panel = chartPanel( page );
	await expect( panel ).toHaveCount( 1 );
	await expect( panel.locator( "[data-chart-key]" ).first() ).toBeVisible();
	await expect( panel.getByText( "12 records match" ) ).toBeVisible();
	await expect( page.getByRole( "button", { name: "Save view", exact: true } ) ).toBeVisible();
	await expect( page.getByText( "Unsaved changes" ) ).toBeVisible();
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();

	const saved = await page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key )! ), VIEW_KEY );
	expect( "tables" in saved.views[ 0 ] ).toBe( false );
	expect( saved.views[ 0 ].items.map( ( item: { kind: string } ) => item.kind ) ).toEqual( [
		"table",
		"table",
		"table",
		"chart",
	] );

	await page.reload();
	await expect( chartPanel( page ) ).toHaveCount( 1 );
	await expect( chartPanel( page ).locator( "[data-chart-key]" ).first() ).toBeVisible();

	// Expand, select a bar, and see the records behind it.
	const expand   = chartPanel( page ).getByRole( "button", { name: `Expand ${ TITLE }`, exact: true } );
	await expand.click();
	const expanded = page.getByRole( "dialog", { name: TITLE, exact: true } );
	await expect( expanded ).toBeVisible();
	const bar      = expanded.locator( "[data-chart-key]" ).first();
	await bar.focus();
	await page.keyboard.press( "Enter" );
	await expect( expanded.locator( "[data-chart-records]" ) ).toBeVisible();
	await expect( expanded.locator( "[data-chart-bar-readout] strong" ) ).toHaveText( /[237]/ );
	await expect( expanded.locator( "[data-chart-records] tbody tr" ).first() ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( expanded ).toHaveCount( 0 );
	await expect( expand ).toBeFocused();

	// The keyboard grip moves the chart above the full-width table.
	const before  = await itemOrder( page );
	const chartId = before[ 3 ]!;
	const handle  = chartPanel( page ).getByRole( "button", { name: /^Reorder / } );
	await handle.focus();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
	// dnd-kit attaches the keyboard listener on the next timer turn.
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowUp" );
	await expect( page.getByRole( "status" ).filter( { hasText: "over position 3 of 4" } ) ).toBeVisible();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toHaveCount( 0 );
	const after   = await itemOrder( page );
	expect( after.indexOf( chartId ) ).toBeLessThan( 3 );
	expect( after ).toHaveLength( 4 );
} );

test( "a chart can be edited and removed, and the last item cannot", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await addStatusChart( page );
	const panel  = chartPanel( page );
	await panel.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await expect( dialog.locator( "[data-chart-key]" ).first() ).toBeVisible();
	page.once( "dialog", ( confirm ) => void confirm.accept() );
	await dialog.getByRole( "button", { name: "Remove chart", exact: true } ).click();
	await expect( page.locator( "[data-chart-id]" ) ).toHaveCount( 0 );
	await expect( page.locator( "[data-table-id]" ) ).toHaveCount( 3 );
} );

test( "a legacy tables-only saved view still loads", async ( { page } ) => {
	await page.addInitScript(
		( [ key, value ] ) => localStorage.setItem( key, value ),
		[
			VIEW_KEY,
			JSON.stringify( {
				version: 1,
				activeViewId: "legacy",
				views: [
					{
						id: "legacy",
						name: "Legacy view",
						tables: [
							{
								id: "legacy-table",
								title: "Legacy notes",
								datasetId: "demo-field-notes",
								span: "full",
								visibleRows: 10,
								refreshSeconds: 30,
								fields: [ { fieldId: "name", label: "Name", width: 180 } ],
								filters: [],
							},
						],
					},
				],
			} ),
		]
	);
	await page.goto( "/" );
	await expect( page.getByRole( "heading", { name: "Legacy notes", exact: true } ) ).toBeVisible();
	await expect( page.locator( "[data-table-id]" ) ).toHaveCount( 1 );
} );

test( "chart controls stay inside a 375px screen", async ( { page } ) => {
	await page.setViewportSize( { width: 375, height: 800 } );
	await page.goto( "/" );
	await addStatusChart( page );
	await expect( chartPanel( page ) ).toBeVisible();
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect( overflow ).toBeLessThanOrEqual( 0 );
	for ( const name of [ `Expand ${ TITLE }`, "Edit chart" ] ) {
		const box = await chartPanel( page ).getByRole( "button", { name, exact: true } ).boundingBox();
		expect( box!.width ).toBeGreaterThanOrEqual( MIN_TARGET );
		expect( box!.height ).toBeGreaterThanOrEqual( MIN_TARGET );
	}
} );

test( "dashboard bars show their value by click or keyboard and dismiss without reflow", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await addStatusChart( page );
	const panel   = chartPanel( page );
	const ready   = panel.getByRole( "button", { name: /^Ready:/ } );
	const blocked = panel.getByRole( "button", { name: /^Blocked:/ } );
	const readout = panel.locator( "[data-chart-bar-readout]" );
	await expect( ready.locator( "title" ) ).toContainText( "Ready:" );
	const height  = await panel.evaluate( ( node ) => node.getBoundingClientRect().height );
	await ready.click();
	await expect( ready ).toHaveAttribute( "aria-pressed", "true" );
	await expect( readout.locator( "span" ) ).toHaveText( "Ready" );
	await expect( readout.locator( "strong" ) ).toHaveText( "7" );
	await expect( readout.locator( "strong" ) ).toBeVisible();
	expect( await panel.evaluate( ( node ) => node.getBoundingClientRect().height ) ).toBe( height );
	await blocked.press( "Space" );
	await expect( blocked ).toHaveAttribute( "aria-pressed", "true" );
	await expect( ready ).toHaveAttribute( "aria-pressed", "false" );
	await expect( readout.locator( "strong" ) ).toHaveText( "2" );
	await expect( readout.locator( "span" ) ).toHaveText( "Blocked" );
	await blocked.press( "Escape" );
	await expect( blocked ).toBeFocused();
	await expect( readout ).toBeEmpty();
	await ready.click();
	await expect( readout ).toContainText( "Ready" );
	await panel.getByRole( "heading", { name: TITLE, exact: true } ).click();
	await expect( readout ).toBeEmpty();
} );

test.describe( "touch chart values", () => {
	test.use( { hasTouch: true, isMobile: true, viewport: { width: 375, height: 800 } } );

	test( "tapping a horizontal bar shows a value within the viewport and tapping again dismisses it", async ( {
		page,
	} ) => {
		await page.goto( "/" );
		await addStatusChart( page, "y" );
		const panel   = chartPanel( page );
		const review  = panel.getByRole( "button", { name: /^Review:/ } );
		const readout = panel.locator( "[data-chart-bar-readout]" );
		await review.tap();
		await expect( readout.locator( "span" ) ).toHaveText( "Review" );
		await expect( readout.locator( "strong" ) ).toHaveText( "3" );
		await expect( readout.locator( "strong" ) ).toBeVisible();
		const box     = await readout.boundingBox();
		expect( box ).not.toBeNull();
		expect( box!.x ).toBeGreaterThanOrEqual( 0 );
		expect( box!.x + box!.width ).toBeLessThanOrEqual( 375 );
		await review.tap();
		await expect( readout ).toBeEmpty();
	} );
} );
