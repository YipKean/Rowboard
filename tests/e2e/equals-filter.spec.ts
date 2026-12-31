import { expect, test, type Locator, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";

// The real default, autosave on: whatever reaches the view is saved without being asked.
test.use( { storageState: { cookies: [], origins: [] } } );

const MERCHANTS = [ "Grab", " grab ", "GrabFood", "Grab Ride", "Grab  Ride" ];
const OPERATORS = [ "Contains text", "Equals", "Is empty", "Is not empty" ];

async function choose( page: Page, scope: Locator, label: string, option: string ) {
	await scope.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

/** The filter values the browser holds as saved, table pre-filters before charts. */
async function savedFilters( page: Page ) {
	const text = await page.evaluate( () => localStorage.getItem( "general-data-dashboard.view-config.v1" ) );
	return ( text ?? "" ).match( /"operator":"[a-zA-Z]+","value":"[^"]*"/g ) ?? [];
}

async function addReceipts( page: Page ) {
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const importer = page.getByRole( "dialog" );
	await importer
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "Receipts.json",
			mimeType: "application/json",
			buffer: Buffer.from( JSON.stringify( MERCHANTS.map( ( merchant ) => ( { merchant } ) ) ) ),
		} );
	await importer.getByRole( "button", { name: "Import and add table", exact: true } ).click();
	await dialogsClosed( page );
	return page.getByRole( "region", { name: "Receipts", exact: true } );
}

test( "a chart filter and a pre-filter with Equals save only when valid, and reopen", async ( { page } ) => {
	test.setTimeout( 90_000 );
	const table = await addReceipts( page );
	const chart = page.locator( "[data-chart-id]" );

	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	let editor     = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, editor, "Dataset", "Receipts" );
	await choose( page, editor, "X axis", "merchant" );
	await choose( page, editor, "Y axis", "Count records" );
	await editor.getByRole( "button", { name: "Add filter", exact: true } ).click();
	await choose( page, editor, "Filter 1 field", "merchant" );
	const operator = editor.getByRole( "button", { name: /^Filter 1 operator:/ } );
	const typed    = editor.getByRole( "textbox", { name: "Filter 1 text", exact: true } );
	await expect( operator ).toHaveAccessibleName( "Filter 1 operator: Contains text" );
	await typed.fill( "grab" );
	await expect( editor.getByText( "5 records match" ) ).toBeVisible();

	// By keyboard: what was typed stays, and focus returns to the operator.
	await operator.press( "Enter" );
	await expect( page.getByRole( "menuitemradio" ) ).toHaveText( OPERATORS );
	await expect( page.getByRole( "menuitemradio", { name: "Contains text", exact: true } ) ).toBeFocused();
	await page.keyboard.press( "ArrowDown" );
	await expect( page.getByRole( "menuitemradio", { name: "Equals", exact: true } ) ).toBeFocused();
	await page.keyboard.press( "Enter" );
	await expect( operator ).toHaveAccessibleName( "Filter 1 operator: Equals" );
	await expect( operator ).toBeFocused();
	await expect( typed ).toHaveValue( "grab" );
	await expect( editor.getByText( "2 records match" ) ).toBeVisible();
	const add     = editor.getByRole( "button", { name: "Add to view", exact: true } );
	for ( const blank of [ "", "   " ] ) {
		await typed.fill( blank );
		await expect( add ).toBeDisabled();
	}
	await typed.fill( " Grab " );
	await add.click();
	await dialogsClosed( page );
	await expect( chart.getByText( "2 records match" ) ).toBeVisible();
	const charted = '"operator":"equals","value":"Grab"';
	await expect.poll( () => savedFilters( page ) ).toEqual( [ charted ] );

	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	editor      = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await editor.getByRole( "button", { name: "Add pre-filter", exact: true } ).click();
	await editor.getByLabel( "Filter name", { exact: true } ).fill( "Just Grab" );
	await choose( page, editor, "Condition 1 field", "merchant" );
	const value = editor.getByRole( "textbox", { name: "Condition 1 text", exact: true } );
	await value.fill( "grab" );
	await choose( page, editor, "Condition 1 operator", "Equals" );
	await expect( value ).toHaveValue( "grab" );
	await choose( page, editor, "Condition 1 operator", "Is empty" );
	await expect( value ).toHaveCount( 0 );
	await choose( page, editor, "Condition 1 operator", "Contains text" );
	await expect( value ).toHaveValue( "grab" );
	await choose( page, editor, "Condition 1 operator", "Equals" );
	await value.fill( "  " );
	const save  = editor.getByRole( "button", { name: "Save pre-filter", exact: true } );
	await save.click();
	await expect( editor.getByRole( "alert" ) ).toHaveText( "Choose a valid condition for merchant." );
	// Longer than autosave waits: the refused filter never reached the view.
	await page.waitForTimeout( 2_000 );
	expect( await savedFilters( page ) ).toEqual( [ charted ] );
	await value.fill( " grab " );
	await save.click();
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	await expect.poll( () => savedFilters( page ) ).toEqual( [ '"operator":"equals","value":"grab"', charted ] );

	await page.reload();
	await expect( chart.getByText( "2 records match" ) ).toBeVisible();
	const tab = table.getByRole( "button", { name: /^Just Grab/ } );
	await expect( tab ).toHaveText( /Just Grab\s*2$/ );
	await tab.click();
	await expect( table.locator( "tr[data-record-id]" ) ).toHaveCount( 2 );

	await chart.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	editor = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await expect( editor.getByRole( "button", { name: /^Filter 1 operator:/ } ) ).toHaveAccessibleName(
		"Filter 1 operator: Equals"
	);
	await expect( editor.getByRole( "textbox", { name: "Filter 1 text", exact: true } ) ).toHaveValue( "Grab" );
	await editor.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await dialogsClosed( page );

	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	editor = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await editor.getByRole( "button", { name: "Edit Just Grab filter", exact: true } ).click();
	await expect( editor.getByRole( "button", { name: /^Condition 1 operator:/ } ) ).toHaveAccessibleName(
		"Condition 1 operator: Equals"
	);
	await expect( editor.getByRole( "textbox", { name: "Condition 1 text", exact: true } ) ).toHaveValue( "grab" );
} );
