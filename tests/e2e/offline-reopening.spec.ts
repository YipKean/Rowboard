import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";

async function waitForServiceWorker( page: Page ) {
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
		if ( navigator.serviceWorker.controller ) {
			return;
		}
		await new Promise<void>( ( resolve, reject ) => {
			const timeout = window.setTimeout(
				() => reject( new Error( "Service worker did not control the page" ) ),
				10_000
			);
			navigator.serviceWorker.addEventListener(
				"controllerchange",
				() => {
					window.clearTimeout( timeout );
					resolve();
				},
				{ once: true }
			);
		} );
	} );
}

async function cachedUrls( page: Page ) {
	return page.evaluate( async () => {
		const urls: string[] = [];
		for ( const name of await caches.keys() ) {
			const cache = await caches.open( name );
			for ( const request of await cache.keys() ) {
				urls.push( request.url );
			}
		}
		return urls;
	} );
}

async function saveView( page: Page ) {
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
}

test( "reopens imported and edited snapshots in a cold offline tab", async ( { page, context }, testInfo ) => {
	await page.goto( "/" );
	await waitForServiceWorker( page );

	const apiUrls       = [ "/api/notifications", "/api/notification-apps" ];
	for ( const path of apiUrls ) {
		const status = await page.evaluate( async ( url ) => {
			const response = await fetch( url, { headers: { Authorization: "Bearer browser-test" } } );
			return response.status;
		}, path );
		expect( status ).toBe( 200 );
	}
	const warmCacheUrls = await cachedUrls( page );
	expect( warmCacheUrls.length ).toBeGreaterThan( 0 );
	for ( const url of warmCacheUrls ) {
		const cached = new URL( url );
		expect( cached.origin ).toBe( new URL( page.url() ).origin );
		expect( cached.search ).toBe( "" );
		expect( cached.pathname ).toMatch( /^\/(?:$|_next\/static\/)/ );
	}

	const sqlitePath  = testInfo.outputPath( "offline.sqlite" );
	await mkdir( dirname( sqlitePath ), { recursive: true } );
	const database    = new DatabaseSync( sqlitePath );
	try {
		database.exec( `CREATE TABLE offline_items (code TEXT, label TEXT);
			INSERT INTO offline_items VALUES ('S-001', 'SQLite snapshot');` );
	} finally {
		database.close();
	}
	const sqliteBytes = await readFile( sqlitePath );

	await context.setOffline( true );
	await page.close();
	const offlinePage      = await context.newPage();
	await offlinePage.goto( "/" );
	await expect( offlinePage.getByRole( "button", { name: "Save view", exact: true } ) ).toBeEnabled();
	const apiFetchRejected = await offlinePage.evaluate( async () => {
		try {
			return ( await fetch( "/api/notifications" ) ).status === 0;
		} catch {
			return true;
		}
	} );
	expect( apiFetchRejected ).toBe( true );

	const addTable   = offlinePage.getByRole( "button", { name: "Add table", exact: true } );
	await addTable.click();
	const jsonDialog = offlinePage.getByRole( "dialog", { name: "Add table", exact: true } );
	await jsonDialog
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "offline.json",
			mimeType: "application/json",
			buffer: Buffer.from( JSON.stringify( [ { code: "J-001", label: "JSON snapshot" } ] ) ),
		} );
	await jsonDialog.getByRole( "button", { name: "Import and add table" } ).click();
	const jsonTable  = offlinePage.getByRole( "region", { name: "offline", exact: true } );
	await expect( jsonTable.getByTitle( "JSON snapshot", { exact: true } ) ).toBeVisible();

	await addTable.click();
	const sqliteDialog = offlinePage.getByRole( "dialog", { name: "Add table", exact: true } );
	await sqliteDialog
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( { name: "offline.sqlite", mimeType: "application/vnd.sqlite3", buffer: sqliteBytes } );
	await sqliteDialog.getByRole( "button", { name: /^SQLite table:/ } ).click();
	await sqliteDialog.getByRole( "menuitemradio", { name: "offline_items", exact: true } ).click();
	await sqliteDialog.getByLabel( "Dataset name", { exact: true } ).fill( "offline SQLite" );
	await sqliteDialog.getByRole( "button", { name: "Import and add table" } ).click();
	const sqliteTable  = offlinePage.getByRole( "region", { name: "offline SQLite", exact: true } );
	await expect( sqliteTable.getByTitle( "SQLite snapshot", { exact: true } ) ).toBeVisible();

	await jsonTable.getByRole( "button", { name: "Add field", exact: true } ).click();
	const fieldDialog = offlinePage.getByRole( "dialog", { name: "Add field", exact: true } );
	await fieldDialog.getByLabel( "Field name", { exact: true } ).fill( "Offline note" );
	await fieldDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	const note        = jsonTable.getByRole( "textbox", { name: "Offline note for J-001", exact: true } );
	await dialogsClosed( offlinePage );
	await note.fill( "Edited while offline" );
	await note.press( "Tab" );
	await saveView( offlinePage );
	await offlinePage.reload();
	await expect(
		offlinePage
			.getByRole( "region", { name: "offline", exact: true } )
			.getByRole( "textbox", { name: "Offline note for J-001", exact: true } )
	).toHaveValue( "Edited while offline" );
	await expect(
		offlinePage
			.getByRole( "region", { name: "offline SQLite", exact: true } )
			.getByTitle( "SQLite snapshot", { exact: true } )
	).toBeVisible();
	await offlinePage.close();
	await context.setOffline( false );
} );
