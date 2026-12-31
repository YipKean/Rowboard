import { expect, test, type Locator, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";

async function choose( page: Page, scope: Locator, label: string, option: string ) {
	await scope.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function addReceipts( page: Page ) {
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const importer = page.getByRole( "dialog" );
	await importer.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( {
		name: "Receipts.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( [
				{ merchant: "A", seen: "2026-11-30T19:00:00Z" },
				{ merchant: "B", seen: "2026-12-01T03:00:00Z" },
			] )
		),
	} );
	await choose( page, importer, "Type for seen", "Date" );
	await importer.getByRole( "button", { name: "Import and add table", exact: true } ).click();
	await dialogsClosed( page );
	return page.getByRole( "region", { name: "Receipts", exact: true } );
}

test( "an open chart and table follow the workspace zone", async ( { page } ) => {
	const table  = await addReceipts( page );
	const dialog = page.getByRole( "dialog" );
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	await choose( page, dialog, "Dataset", "Receipts" );
	await choose( page, dialog, "X axis", "seen" );
	await choose( page, dialog, "Y axis", "Count records" );
	await expect( dialog.locator( "[data-chart-key]" ) ).toHaveCount( 1 );
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await dialogsClosed( page );
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Add pre-filter" } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "December" );
	await choose( page, dialog, "Condition 1 field", "seen" );
	await choose( page, dialog, "Condition 1 operator", "After" );
	await dialog.locator( "input[type=date]" ).fill( "2026-11-30" );
	await dialog.getByRole( "button", { name: "Save pre-filter" } ).click();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	const tab    = table.getByRole( "button", { name: /^December/ } );
	await expect( tab ).toHaveText( /December\s*2$/ );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await dialog.getByLabel( "Time zone" ).selectOption( "UTC" );
	await page.keyboard.press( "Escape" );
	await dialogsClosed( page );
	await expect( tab ).toHaveText( /December\s*1$/ );
	await expect( table.locator( "tbody" ) ).toContainText( "11/30/2026" );
	const chart  = page.locator( "[data-chart-id]" );
	await expect( chart.locator( "[data-chart-key]" ) ).toHaveCount( 2 );
	await chart.getByRole( "button", { name: /^Expand / } ).click();
	await dialog.locator( "[data-chart-key]" ).first().press( "Enter" );
	await expect( dialog.locator( "[data-chart-records] tbody tr" ) ).toHaveCount( 1 );
	await page.keyboard.press( "Escape" );
	await chart.getByRole( "button", { name: "Edit chart" } ).click();
	await expect( dialog.locator( "[data-chart-key]" ) ).toHaveCount( 2 );
	await page.keyboard.press( "Escape" );
	await page.reload();
	await expect( tab ).toHaveText( /December\s*1$/ );
	await page.setViewportSize( { width: 375, height: 800 } );
	await expect(
		table
			.getByText( /11\/30\/2026/ )
			.filter( { visible: true } )
			.first()
	).toBeVisible();
} );

test( "invalid zone remains untouched until a choice, even without enumeration", async ( { page } ) => {
	const key = "general-data-dashboard.time-zone.v1";
	await page.addInitScript( ( key ) => {
		Object.defineProperty( Intl, "supportedValuesOf", { value: undefined } );
		localStorage.setItem( key, "No/Such" );
	}, key );
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await expect( page.getByText( /Saved time zone unavailable/ ) ).toBeVisible();
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), key ) ).toBe( "No/Such" );
	await page.getByLabel( "Time zone" ).selectOption( "UTC" );
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), key ) ).toBe( "UTC" );
} );

test( "relative table and chart roll over together without editing the view", async ( { page } ) => {
	test.setTimeout( 90000 );
	await page.clock.install( { time: new Date( "2026-12-29T15:55:00Z" ) } );
	const table  = await addReceipts( page );
	const dialog = page.getByRole( "dialog" );
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	await choose( page, dialog, "Dataset", "Receipts" );
	await choose( page, dialog, "X axis", "seen" );
	await choose( page, dialog, "Y axis", "Count records" );
	await dialog.getByRole( "button", { name: "Add filter", exact: true } ).click();
	await choose( page, dialog, "Filter 1 field", "seen" );
	const days   = dialog.getByRole( "spinbutton", { name: /Days/ } );
	await expect( days ).toHaveValue( "30" );
	await page.setViewportSize( { width: 375, height: 800 } );
	await expect( dialog.getByRole( "button", { name: "90 days", exact: true } ) ).toBeVisible();
	expect( await dialog.evaluate( ( el ) => el.scrollWidth <= el.clientWidth ) ).toBeTruthy();
	await page.setViewportSize( { width: 1280, height: 900 } );
	await expect( dialog.getByText( /30 Nov 2026.*29 Dec 2026/ ) ).toBeVisible();
	await days.fill( "3651" );
	await expect( dialog.getByRole( "button", { name: "Add to view" } ) ).toBeDisabled();
	await dialog.getByRole( "button", { name: "7 days", exact: true } ).click();
	await expect( days ).toHaveValue( "7" );
	await dialog.getByRole( "button", { name: "30 days", exact: true } ).click();
	await expect( dialog.getByText( "2 records match" ) ).toBeVisible();
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await dialogsClosed( page );
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Add pre-filter" } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "Recent" );
	await choose( page, dialog, "Condition 1 field", "seen" );
	await expect( days ).toHaveValue( "30" );
	await dialog.getByRole( "button", { name: "Save pre-filter" } ).click();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	const tab    = table.getByRole( "button", { name: /^Recent/ } );
	await expect( tab ).toHaveText( /Recent\s*2$/ );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();
	const chart  = page.locator( "[data-chart-id]" );
	await page.clock.fastForward( "00:06:00" );
	await expect( tab ).toHaveText( /Recent\s*2$/ );
	await page.clock.fastForward( "24:00:00" );
	await expect( tab ).toHaveText( /Recent\s*0$/ );
	await expect( chart.getByText( "0 records match" ) ).toBeVisible();
	await expect( page.getByText( "Unsaved changes" ) ).toHaveCount( 0 );
	await page.reload();
	await expect( tab ).toHaveText( /Recent\s*0$/ );
} );

test( "last month distinguishes a partial page from a complete zero", async ( { page } ) => {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.clock.install( { time: new Date( "2026-09-29T00:00:00Z" ) } );
	await page.goto( "/" );
	const table  = page.locator( 'section[data-dataset-id="notifications"]' );
	await table.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
	await expect( table.getByText( /50 loaded, back to 27 Sep/ ) ).toBeVisible();
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const dialog = page.getByRole( "dialog" );
	await dialog.getByRole( "button", { name: "Add pre-filter" } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "Previous month" );
	await choose( page, dialog, "Condition 1 field", "Received" );
	await choose( page, dialog, "Condition 1 operator", "Last month" );
	await expect( dialog.getByRole( "spinbutton", { name: /Days/ } ) ).toHaveCount( 0 );
	await dialog.getByRole( "button", { name: "Save pre-filter" } ).click();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	const tab    = table.getByRole( "button", { name: /^Previous month/ } );
	await expect( tab ).toHaveText( /0\+$/ );
	await tab.click();
	await expect( table.getByText( /Period not reached/ ) ).toBeVisible();
	await table.getByRole( "button", { name: /Load older/ } ).click();
	await expect( tab ).toHaveText( /0$/ );
	await expect( table.getByText( /Period not reached/ ) ).toHaveCount( 0 );
} );
