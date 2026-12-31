import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";
import { addFromMenu } from "../support/addMenu";

function jsonFile( name: string, rows: Record<string, string | number>[] ) {
	return { name: `${ name }.json`, mimeType: "application/json", buffer: Buffer.from( JSON.stringify( rows ) ) };
}

async function openAddTable( page: Page ) {
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await addFromMenu( page, "Table" );
	return page.getByRole( "dialog", { name: "Add table", exact: true } );
}

async function selectDataset( page: Page, name: string ) {
	const dialog   = await openAddTable( page );
	const selector = dialog.getByRole( "button", { name: /^Dataset:/ } );
	if ( ( await selector.getAttribute( "aria-label" ) ) === `Dataset: ${ name }` ) {
		return dialog;
	}
	await selector.click();
	await dialog.getByRole( "menuitemradio", { name, exact: true } ).click();
	return dialog;
}

async function saveView( page: Page ) {
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
}

test( "replacement keeps saved tables and matches annotations by key", async ( { page }, testInfo ) => {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	const first         = await openAddTable( page );
	const original      = jsonFile( "inventory", [
		{ code: "001", item: "Batteries", stock: 3 },
		{ code: "002", item: "Tape", stock: 7 },
		{ code: "003", item: "Clips", stock: 5 },
	] );
	await first.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( original );
	await first.getByRole( "checkbox", { name: "Show stock", exact: true } ).uncheck();
	await first.getByRole( "button", { name: "Import and add table" } ).click();
	const inventory     = page.getByRole( "region", { name: "inventory", exact: true } );
	await expect( inventory.getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	await inventory.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const tableSettings = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await tableSettings.locator( "summary" ).filter( { hasText: "Table settings" } ).click();
	await tableSettings.getByRole( "button", { name: /^Sort records by:/ } ).click();
	await tableSettings.getByRole( "menuitemradio", { name: "stock", exact: true } ).click();
	await tableSettings.getByRole( "button", { name: "Done", exact: true } ).click();
	const datasetId     = await inventory.getAttribute( "data-dataset-id" );
	await inventory.getByRole( "button", { name: "Add field", exact: true } ).click();
	const field         = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await field.getByLabel( "Field name", { exact: true } ).fill( "Stock note" );
	await field.getByRole( "button", { name: "Add field", exact: true } ).click();
	const note          = ( code: string ) =>
		inventory.getByRole( "textbox", { name: `Stock note for ${ code }`, exact: true } );
	await dialogsClosed( page );
	await note( "001" ).fill( "Counted manually" );
	await note( "001" ).press( "Tab" );
	await note( "002" ).fill( "Needs recount" );
	await note( "002" ).press( "Tab" );
	await saveView( page );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const workspace     = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await workspace.getByRole( "button", { name: "New view", exact: true } ).click();
	await workspace.getByLabel( "View name", { exact: true } ).fill( "Second inventory view" );
	await workspace.getByRole( "button", { name: "Done", exact: true } ).click();
	const second        = await selectDataset( page, "inventory" );
	await second.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect( inventory.getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	await saveView( page );

	const otherTab = await page.context().newPage();
	await otherTab.goto( "/" );
	await expect(
		otherTab.getByRole( "region", { name: "inventory", exact: true } ).getByTitle( "Tape", { exact: true } )
	).toBeVisible();
	const stale    = await selectDataset( otherTab, "inventory" );
	await stale.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await stale.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( original );
	await stale.getByRole( "button", { name: "Review replacement", exact: true } ).click();
	await expect( stale.getByRole( "button", { name: "Replace snapshot", exact: true } ) ).toBeEnabled();
	await page.bringToFront();

	const replacement = await selectDataset( page, "inventory" );
	await replacement.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	const replace     = replacement;
	await replace
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( jsonFile( "incomplete", [ { code: "001", item: "Batteries" } ] ) );
	await replace.getByRole( "button", { name: "Review replacement", exact: true } ).click();
	await expect( replace.getByText( /referenced fields are missing or incompatible/i ) ).toBeVisible();
	await expect( replace.getByRole( "button", { name: "Replace snapshot", exact: true } ) ).toBeDisabled();
	await replace.getByRole( "button", { name: "Cancel replacement", exact: true } ).click();
	await replace.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( inventory.getByTitle( "Tape", { exact: true } ) ).toBeVisible();

	await selectDataset( page, "inventory" );
	await replace.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	const incomingPath = testInfo.outputPath( "incoming.sqlite" );
	await mkdir( dirname( incomingPath ), { recursive: true } );
	const incoming     = new DatabaseSync( incomingPath );
	try {
		incoming.exec( `
			CREATE TABLE inventory (quantity INTEGER, item TEXT, code TEXT);
			INSERT INTO inventory VALUES (5, 'Clips', '003'), (9, 'Updated batteries', '001'), (2, 'Labels', '004');
		` );
	} finally {
		incoming.close();
	}
	await replace
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "incoming.sqlite",
			mimeType: "application/vnd.sqlite3",
			buffer: await readFile( incomingPath ),
		} );
	await replace.getByRole( "button", { name: /^SQLite table:/ } ).click();
	await replace.getByRole( "menuitemradio", { name: "inventory", exact: true } ).click();
	await expect( replace.getByText( "Updated batteries", { exact: true } ) ).toBeVisible();
	await replace.getByRole( "button", { name: "Review replacement", exact: true } ).click();
	await expect(
		replace.getByText( "Second inventory view (saved view) · inventory", { exact: true } )
	).toBeVisible();
	await expect( replace.getByText( "Overview (saved view) · inventory", { exact: true } ) ).toBeVisible();
	await expect(
		replace.getByText( "Overview (saved view) · inventory: record sort", { exact: true } )
	).toBeVisible();
	await replace.getByRole( "button", { name: /^Map stock to:/ } ).click();
	await replace.getByRole( "menuitemradio", { name: "quantity", exact: true } ).click();
	await replace.getByRole( "button", { name: /^Match records by:/ } ).click();
	await replace.getByRole( "menuitemradio", { name: "code", exact: true } ).click();
	await expect( replace.getByText( /1 .*will no longer match a record/i ) ).toBeVisible();
	await replace.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await expect(
		replace.getByRole( "status" ).filter( { hasText: "Snapshot replaced in this browser." } )
	).toBeVisible();
	await replace.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( inventory ).toHaveAttribute( "data-dataset-id", datasetId! );
	await expect( inventory.getByTitle( "Updated batteries", { exact: true } ) ).toBeVisible();
	await expect( inventory.getByTitle( "Tape", { exact: true } ) ).toHaveCount( 0 );
	await otherTab.bringToFront();
	await stale.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await expect( stale.getByRole( "alert" ) ).toContainText(
		"This snapshot changed in another tab or on another device."
	);
	await otherTab.close();
	await page.reload();
	await expect( inventory.getByTitle( "Updated batteries", { exact: true } ) ).toBeVisible();
	const savedViews   = page.getByRole( "navigation", { name: "Saved views" } );
	await savedViews.getByRole( "button", { name: /^Second inventory view/ } ).click();
	await page.getByRole( "button", { name: /^Overview \d+ tables$/ } ).click();
	await expect( inventory ).toHaveAttribute( "data-dataset-id", datasetId! );
	await expect( inventory.getByRole( "button", { name: /^Show details for/ } ).first() ).toHaveAccessibleName(
		/004/
	);
	await expect( note( "001" ) ).toHaveValue( "Counted manually" );
	await expect( note( "004" ) ).toHaveValue( "" );
} );
