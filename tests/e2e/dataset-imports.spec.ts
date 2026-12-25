import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test, type Page } from "@playwright/test";

async function openImport( page: Page ) {
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const dialog = page.getByRole( "dialog" );
	return dialog;
}

function openImportedTable( page: Page, name: string ) {
	return page.getByRole( "region", { name, exact: true } );
}

test( "JSON snapshots survive reload and can be added to another view", async ( { page } ) => {
	await page.setViewportSize( { width: 390, height: 850 } );
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	const menuButton      = page.getByRole( "button", { name: "Menu", exact: true } );
	const workspaceButton = page.getByRole( "button", { name: "Workspace settings", exact: true } );
	const settings        = page.getByRole( "dialog", { name: "Workspace settings" } );
	const viewName        = settings.getByLabel( "View name", { exact: true } );
	await menuButton.click();
	await workspaceButton.click();
	await viewName.fill( "Inventory overview" );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	const dialog          = await openImport( page );
	const file            = dialog.locator( 'input[type="file"]' );
	await file.setInputFiles( {
		name: "inventory.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( {
				items: Array.from( { length: 60 }, ( _, index ) => ( {
					code: `${ index + 1 }`.padStart( 5, "0" ),
					stock: index,
					metadata: { supplier: `Supplier ${ index + 1 }` },
				} ) ),
			} )
		),
	} );
	await dialog.getByRole( "button", { name: /^JSON array:/ } ).click();
	await dialog.getByRole( "menuitemradio", { name: /^items\b/ } ).click();
	const datasetName     = dialog.getByLabel( "Dataset name", { exact: true } );
	await datasetName.fill( "inventory" );
	await datasetName.press( "Enter" );
	await expect( dialog ).toBeVisible();
	await expect( dialog.getByText( "00001", { exact: true } ) ).toBeVisible();
	await expect.poll( () => page.evaluate( () => document.documentElement.scrollWidth ) ).toBe( 390 );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	const inventory       = openImportedTable( page, "inventory" );
	// All 60 records are kept; the first page shows 50 of them.
	const lastRecord      = inventory.getByRole( "button", {
		name: "Show details for 00050 in table",
		exact: true,
	} );
	await expect( lastRecord ).toBeVisible();
	await expect( inventory.getByRole( "status" ) ).toContainText( "Showing 1–50 of 60 records" );
	await expect( inventory.getByText( "Supplier 1", { exact: false } ) ).toHaveCount( 0 );
	await inventory.getByRole( "button", { name: /show details for 00001/i } ).click();
	await expect(
		inventory.getByText( '{"supplier":"Supplier 1"}', { exact: true } ).filter( { visible: true } )
	).toBeVisible();
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
	await page.reload();
	await expect( lastRecord ).toBeVisible();
	await menuButton.click();
	await workspaceButton.click();
	await expect( viewName ).toHaveValue( "Inventory overview" );
	await settings.getByRole( "button", { name: "New view", exact: true } ).click();
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( inventory ).toHaveCount( 0 );
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const addTable        = page.getByRole( "dialog", { name: "Add table", exact: true } );
	await addTable.getByRole( "button", { name: /^Dataset:/ } ).click();
	await addTable.getByRole( "menuitemradio", { name: "inventory", exact: true } ).click();
	await addTable.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect( lastRecord ).toBeVisible();
} );

test( "tables sharing a snapshot save independent whole-snapshot sort orders", async ( { page } ) => {
	await page.setViewportSize( { width: 320, height: 850 } );
	await page.goto( "/" );
	const dialog      = await openImport( page );
	await dialog
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "stock.json",
			mimeType: "application/json",
			buffer: Buffer.from(
				JSON.stringify(
					Array.from( { length: 60 }, ( _, index ) => ( {
						code: `ITEM-${ index + 1 }`,
						stock: index === 59 ? 100 : index,
					} ) )
				)
			),
		} );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	const stock       = openImportedTable( page, "stock" );
	const edit        = stock.getByRole( "button", { name: "Edit table", exact: true } );
	const settings    = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	async function openSortSettings( title: string ) {
		await openImportedTable( page, title ).getByRole( "button", { name: "Edit table", exact: true } ).click();
		await settings.locator( "summary" ).filter( { hasText: "Table settings" } ).click();
	}
	const field       = settings.getByRole( "button", { name: /^Sort records by:/ } );
	const direction   = settings.getByRole( "button", { name: /^Sort direction:/ } );
	const done        = settings.getByRole( "button", { name: "Done", exact: true } );
	const firstRecord = ( title: string ) =>
		openImportedTable( page, title )
			.getByRole( "button", { name: /^Show details for ITEM-/ } )
			.first();
	await expect( firstRecord( "stock" ) ).toHaveAccessibleName( /ITEM-1 in table/ );
	await openSortSettings( "stock" );
	await field.press( "Enter" );
	await expect( settings.getByRole( "menuitemradio", { name: "Source order" } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( field ).toBeFocused();
	await field.click();
	await settings.getByRole( "menuitemradio", { name: "stock", exact: true } ).click();
	await direction.click();
	await settings.getByRole( "menuitemradio", { name: "Descending" } ).click();
	await expect.poll( () => page.evaluate( () => document.documentElement.scrollWidth ) ).toBe( 320 );
	await done.click();
	await expect( edit ).toBeFocused();
	await expect( firstRecord( "stock" ) ).toHaveAccessibleName( /ITEM-60 in table/ );

	await page.setViewportSize( { width: 1280, height: 850 } );
	await edit.click();
	await settings.getByRole( "button", { name: "Duplicate table" } ).click();
	await done.click();
	await openSortSettings( "stock copy" );
	await direction.click();
	await settings.getByRole( "menuitemradio", { name: "Ascending" } ).click();
	await done.click();
	await expect( firstRecord( "stock copy" ) ).toHaveAccessibleName( /ITEM-1 in table/ );
	await expect( firstRecord( "stock" ) ).toHaveAccessibleName( /ITEM-60 in table/ );
	await expect( stock.getByRole( "columnheader", { name: "stock", exact: true } ) ).toHaveAttribute(
		"aria-sort",
		"descending"
	);
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
	await page.reload();
	await expect( firstRecord( "stock" ) ).toHaveAccessibleName( /ITEM-60 in table/ );
	await expect( firstRecord( "stock copy" ) ).toHaveAccessibleName( /ITEM-1 in table/ );
	await openSortSettings( "stock" );
	await field.click();
	await settings.getByRole( "menuitemradio", { name: "Source order" } ).click();
	await done.click();
	await expect( firstRecord( "stock" ) ).toHaveAccessibleName( /ITEM-1 in table/ );
	await expect( stock.getByRole( "columnheader", { name: "stock", exact: true } ) ).not.toHaveAttribute(
		"aria-sort"
	);
} );

test( "SQLite imports a selected table and rejects a table over the record limit", async ( {
	page,
}, testInfo ) => {
	const databasePath = testInfo.outputPath( "places.sqlite" );
	await mkdir( dirname( databasePath ), { recursive: true } );
	const database     = new DatabaseSync( databasePath );
	try {
		database.exec( `
			CREATE TABLE "City list" (code TEXT, name TEXT, exact_id INTEGER, recorded INTEGER);
			INSERT INTO "City list" VALUES ('00123', 'Ipoh', 9007199254740993, 1704110400000);
			INSERT INTO "City list" VALUES ('00124', 'Kuching', 2, 1704196800000);
			CREATE TABLE oversized (number INTEGER);
			WITH RECURSIVE numbers(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 1001)
			INSERT INTO oversized SELECT n FROM numbers;
			CREATE VIEW city_view AS SELECT * FROM "City list";
		` );
	} finally {
		database.close();
	}
	await page.goto( "/" );
	const dialog       = await openImport( page );
	await dialog
		.locator( 'input[type="file"]' )
		.setInputFiles( {
			name: "places.sqlite",
			mimeType: "application/vnd.sqlite3",
			buffer: await readFile( databasePath ),
		} );
	const tables       = dialog.getByRole( "button", { name: /^SQLite table:/ } );
	await tables.click();
	await expect( dialog.getByRole( "menuitemradio", { name: "city_view", exact: true } ) ).toHaveCount( 0 );
	await dialog.getByRole( "menuitemradio", { name: "oversized", exact: true } ).click();
	await expect( dialog.getByRole( "alert" ) ).toContainText( /1,000/ );
	await tables.click();
	await dialog.getByRole( "menuitemradio", { name: "City list", exact: true } ).click();
	await dialog.getByLabel( "Dataset name", { exact: true } ).fill( "places" );
	await expect( dialog.getByText( "00123", { exact: true } ) ).toBeVisible();
	await dialog.getByRole( "button", { name: /^Type for recorded:/ } ).click();
	await dialog.getByRole( "menuitemradio", { name: "Date", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	const places       = openImportedTable( page, "places" );
	await expect( places.getByTitle( "Ipoh", { exact: true } ) ).toBeVisible();
	await expect( places.getByTitle( "9007199254740993", { exact: true } ) ).toBeVisible();
	const ipoh         = places.getByTitle( "Ipoh", { exact: true } );
	const kuching      = places.getByTitle( "Kuching", { exact: true } );
	await expect( kuching ).toBeVisible();
	await places.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const settings     = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await settings.locator( "summary" ).filter( { hasText: "Source-supported filters" } ).click();
	await settings.getByRole( "button", { name: "Add source filter" } ).click();
	await settings.getByRole( "button", { name: /^Field:/ } ).click();
	await settings.getByRole( "menuitemradio", { name: "recorded", exact: true } ).click();
	await settings.getByLabel( "Value", { exact: true } ).fill( "2024-01-01" );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( ipoh ).toBeVisible();
	await expect( kuching ).toHaveCount( 0 );
} );
