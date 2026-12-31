import { test, expect, type Locator, type Page } from "@playwright/test";
import { addFromMenu } from "../support/addMenu";

const FIXTURE = "http://127.0.0.1:3100/__test/";

async function connectLive( page: Page ) {
	await page.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
}

async function choose( page: Page, dialog: Locator, label: string, option: string ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function addParsedField( page: Page, table: Locator ) {
	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await dialog.getByLabel( "Field name", { exact: true } ).fill( "Paid" );
	await choose( page, dialog, "Field type", "Number" );
	await dialog.getByLabel( "Allow parser", { exact: true } ).check();
	await expect( dialog.getByText( /^The first number found is used\./ ) ).toBeVisible();
	// No source is preselected, so saving asks for one.
	await dialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( dialog.getByRole( "alert" ) ).toHaveText( "Choose the field to read numbers from." );
	await expect( dialog.getByRole( "button", { name: /^Read number from:/ } ) ).toBeFocused();
	await choose( page, dialog, "Read number from", "Message" );
	await dialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( dialog ).toHaveCount( 0 );
}

async function addPaidChart( page: Page ) {
	await addFromMenu( page, "Chart" );
	const dialog = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, dialog, "Dataset", "Notifications (live)" );
	await choose( page, dialog, "X axis", "App" );
	await choose( page, dialog, "Y axis", "Paid" );
	await expect( dialog.locator( '[data-chart-key="value:Parse bank"]' ) ).toHaveAttribute(
		"data-chart-value",
		"1242.25"
	);
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await expect( dialog ).toHaveCount( 0 );
}

test( "a parsed number field uses the first number, keeps a picked one, and feeds charts", async ( {
	page,
} ) => {
	test.setTimeout( 120_000 );
	await page.request.post( FIXTURE + "reset" );
	try {
		for ( const [ title, text ] of [
			[ "Two amounts", "Paid RM 18.50 to Example shop. Balance RM 1,200.25" ],
			[ "One amount", "MYR 42 received" ],
			[ "No amount", "Payment pending" ],
		] ) {
			const response = await page.request.post( FIXTURE + "add", {
				data: { title, text, appName: "Parse bank", packageName: "com.test.parse" },
			} );
			expect( response.ok() ).toBe( true );
		}
		await page.setViewportSize( { width: 1280, height: 900 } );
		await page.goto( "/" );
		await connectLive( page );
		const live = page.locator( '[data-dataset-id="notifications"]' );
		const row  = ( title: string ) => live.getByRole( "table" ).getByRole( "row" ).filter( { hasText: title } );
		const paid = ( title: string ) => row( title ).getByRole( "spinbutton", { name: /^Paid for / } );
		await expect( row( "Two amounts" ) ).toBeVisible();
		await addParsedField( page, live );

		await expect( paid( "Two amounts" ) ).toHaveValue( "18.5" );
		await expect( row( "Two amounts" ).getByText( "Parsed", { exact: true } ) ).toBeVisible();
		await expect( paid( "One amount" ) ).toHaveValue( "42" );
		await expect( row( "One amount" ).getByText( "Parsed", { exact: true } ) ).toBeVisible();
		await expect( row( "One amount" ).getByRole( "button", { name: / of \d/ } ) ).toHaveCount( 0 );
		await expect( paid( "No amount" ) ).toHaveValue( "" );
		await expect( row( "No amount" ).getByText( "Parsed", { exact: true } ) ).toHaveCount( 0 );

		await row( "Two amounts" )
			.getByRole( "button", { name: /^1 of 2/ } )
			.click();
		const picker = page.getByRole( "dialog", { name: "Choose Paid", exact: true } );
		const first  = picker.getByRole( "button", { name: /^18\.50/ } );
		await expect( first ).toBeFocused();
		await expect( first ).toHaveAttribute( "aria-pressed", "true" );
		await expect( first ).toContainText( "First found" );
		await expect( picker.locator( "mark" ) ).toHaveText( [ "18.50", "1,200.25" ] );
		await picker.getByRole( "button", { name: /^1,200\.25/ } ).click();
		await expect( picker ).toHaveCount( 0 );
		await expect( paid( "Two amounts" ) ).toHaveValue( "1200.25" );
		await expect( row( "Two amounts" ).getByText( "Confirmed", { exact: true } ) ).toBeVisible();
		await expect( row( "Two amounts" ).getByRole( "button", { name: /^2 of 2/ } ) ).toBeFocused();

		// The chart sums the picked number, then follows the record back to automatic.
		await addPaidChart( page );
		const bank    = page.locator( "[data-chart-id]" ).locator( '[data-chart-key="value:Parse bank"]' );
		await expect( bank ).toHaveAttribute( "data-chart-value", "1242.25" );
		await bank.click();
		const readout = page.locator( "[data-chart-bar-readout]" );
		await expect( readout.locator( "span" ) ).toHaveText( "Parse bank" );
		await expect( readout.locator( "strong" ) ).toHaveText( "1,242.25" );
		await row( "Two amounts" )
			.getByRole( "button", { name: /^Reset Paid for / } )
			.click();
		await expect( paid( "Two amounts" ) ).toHaveValue( "18.5" );
		await expect( row( "Two amounts" ).getByRole( "button", { name: /^1 of 2/ } ) ).toBeVisible();
		await expect( bank ).toHaveAttribute( "data-chart-value", "60.5" );

		// On a phone the picker is the full-width bottom sheet.
		await page.setViewportSize( { width: 390, height: 844 } );
		const card   = live.getByRole( "listitem" ).filter( { hasText: "Two amounts" } );
		await card.getByRole( "button", { name: /^Show editable review fields for / } ).click();
		await card.getByRole( "button", { name: /^1 of 2/ } ).click();
		await expect( picker ).toHaveCSS( "transform", "none" );
		const bounds = await picker.boundingBox();
		expect( bounds ).not.toBeNull();
		expect( bounds!.x ).toBeGreaterThanOrEqual( 0 );
		expect( bounds!.width ).toBeGreaterThan( 370 );
		expect( bounds!.x + bounds!.width ).toBeLessThanOrEqual( 390 );
		await page.keyboard.press( "Escape" );
		await expect( picker ).toHaveCount( 0 );
	} finally {
		await page.request.post( FIXTURE + "reset" );
	}
} );
