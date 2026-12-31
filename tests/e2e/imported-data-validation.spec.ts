import { expect, test, type Locator, type Page } from "@playwright/test";
import { addFromMenu } from "../support/addMenu";

function jsonFile( name: string, body: unknown ) {
	return {
		name,
		mimeType: "application/json",
		buffer: Buffer.from( typeof body === "string" ? body : JSON.stringify( body ) ),
	};
}

function parts( count: number ) {
	return Array.from( { length: count }, ( _, index ) => ( {
		code: `ITEM-${ index + 1 }`,
		category: index % 3 === 0 ? "Tools" : "Parts",
		stock: index,
		supplier: `Supplier ${ index % 4 }`,
	} ) );
}

async function openAddTable( page: Page ) {
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await addFromMenu( page, "Table" );
	return page.getByRole( "dialog", { name: "Add table", exact: true } );
}

async function saveView( page: Page ) {
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
}

async function waitForServiceWorker( page: Page ) {
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
		if ( navigator.serviceWorker.controller ) {
			return;
		}
		await new Promise<void>( ( resolve ) =>
			navigator.serviceWorker.addEventListener( "controllerchange", () => resolve() )
		);
	} );
}

async function configureTable(
	page: Page,
	table: Locator,
	hiddenField: string,
	[ field, operator, value ]: [string, string, string]
) {
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const settings = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await settings.getByRole( "checkbox", { name: hiddenField, exact: true } ).uncheck();
	await settings.locator( "summary" ).filter( { hasText: "Source-supported filters" } ).click();
	await settings.getByRole( "button", { name: "Add source filter" } ).click();
	await settings.getByRole( "button", { name: /^Field:/ } ).click();
	await settings.getByRole( "menuitemradio", { name: field, exact: true } ).click();
	await settings.getByRole( "button", { name: /^Operator:/ } ).click();
	await settings.getByRole( "menuitemradio", { name: operator, exact: true } ).click();
	await settings.getByLabel( "Value", { exact: true } ).fill( value );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
}

function recordButtons( table: Locator ) {
	return table.getByRole( "button", { name: /^Show details for ITEM-/ } );
}

test( "the import dialog rejects malformed files and the record limit without truncating", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 390, height: 850 } );
	await page.goto( "/" );
	const dialog       = await openAddTable( page );
	const file         = dialog.getByLabel( "Choose JSON or SQLite file" );
	const alert        = dialog.getByRole( "alert" );
	const importButton = dialog.getByRole( "button", { name: "Import and add table" } );

	for ( const [ input, message ] of [
		[ jsonFile( "broken.json", "{" ), "This is not valid JSON." ],
		[ jsonFile( "numbers.json", [ 1, 2 ] ), "The selected array must contain record objects." ],
		[
			jsonFile( "settings.json", { name: "no arrays" } ),
			"Choose a JSON root array or an object with a top-level array.",
		],
		[
			{
				name: "broken.sqlite",
				mimeType: "application/vnd.sqlite3",
				buffer: Buffer.from( "not a database" ),
			},
			"This SQLite file could not be read safely.",
		],
		[
			{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from( "x" ) },
			"Choose a JSON or SQLite database file.",
		],
		[ jsonFile( "over.json", parts( 1001 ) ), "more than 1,000 records" ],
	] as const ) {
		await file.setInputFiles( input );
		await expect( alert ).toContainText( message );
		await expect(
			dialog.getByRole( "button", { name: "Import and add table", disabled: false } )
		).toHaveCount( 0 );
	}

	await file.setInputFiles( jsonFile( "limit.json", parts( 1000 ) ) );
	await expect( alert ).toHaveCount( 0 );
	await importButton.click();
	const limit = page.getByRole( "region", { name: "limit", exact: true } );
	// Every record is kept; the table shows them 50 to a page.
	await expect( recordButtons( limit ) ).toHaveCount( 50 );
	await expect( limit.getByRole( "status" ) ).toContainText( "Showing 1–50 of 1,000 records" );
	const pager = limit.getByRole( "navigation", { name: "limit pages" } );
	await expect( pager.getByText( "of 20", { exact: true } ) ).toBeVisible();
	await pager.locator( '[aria-current="page"]' ).click();
	await pager.getByLabel( "Go to page", { exact: true } ).fill( "20" );
	await pager.getByLabel( "Go to page", { exact: true } ).press( "Enter" );
	await expect( limit.getByRole( "status" ) ).toContainText( "Showing 951–1,000 of 1,000 records" );
	await expect(
		limit.getByRole( "button", { name: "Show details for ITEM-1000 in table", exact: true } )
	).toHaveCount( 1 );
	await expect.poll( () => page.evaluate( () => document.documentElement.scrollWidth ) ).toBe( 390 );
} );

test( "a reused imported dataset keeps per-view fields and filters through a cold offline reopen", async ( {
	page,
	context,
} ) => {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	await waitForServiceWorker( page );

	const first = await openAddTable( page );
	await first.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( jsonFile( "parts.json", parts( 60 ) ) );
	await first.getByRole( "button", { name: "Import and add table" } ).click();
	const table = page.getByRole( "region", { name: "parts", exact: true } );
	await configureTable( page, table, "supplier", [ "category", "equals", "Tools" ] );
	await expect( recordButtons( table ) ).toHaveCount( 20 );
	await saveView( page );

	const workspace = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await workspace.getByRole( "button", { name: "New view", exact: true } ).click();
	await workspace.getByLabel( "View name", { exact: true } ).fill( "Stock levels" );
	await workspace.getByRole( "button", { name: "Done", exact: true } ).click();
	const second    = await openAddTable( page );
	await second.getByRole( "button", { name: /^Dataset:/ } ).click();
	await second.getByRole( "menuitemradio", { name: "parts", exact: true } ).click();
	await second.getByRole( "button", { name: "Add table", exact: true } ).click();
	await configureTable( page, table, "category", [ "stock", "greater than", "55" ] );
	await expect( recordButtons( table ) ).toHaveCount( 4 );
	await saveView( page );
	const datasetId = await table.getAttribute( "data-dataset-id" );

	await context.setOffline( true );
	await page.close();
	const offline      = await context.newPage();
	await offline.goto( "/" );
	const offlineTable = offline.getByRole( "region", { name: "parts", exact: true } );
	const header       = ( name: string ) => offlineTable.getByRole( "columnheader", { name, exact: true } );

	await expect( recordButtons( offlineTable ) ).toHaveCount( 4 );
	await expect( recordButtons( offlineTable ).first() ).toHaveAccessibleName( /ITEM-57 in table/ );
	await expect( header( "category" ) ).toHaveCount( 0 );
	await expect( header( "supplier" ) ).toBeVisible();

	await offline
		.getByRole( "navigation", { name: "Saved views" } )
		.getByRole( "button", { name: /^Stock levels/ } )
		.click();
	await offline.getByRole( "button", { name: /^Overview \d+ tables?$/ } ).click();
	await expect( offlineTable ).toHaveAttribute( "data-dataset-id", datasetId! );
	await expect( recordButtons( offlineTable ) ).toHaveCount( 20 );
	await expect( header( "supplier" ) ).toHaveCount( 0 );
	await expect( header( "category" ) ).toBeVisible();
	await offline.close();
	await context.setOffline( false );
} );
