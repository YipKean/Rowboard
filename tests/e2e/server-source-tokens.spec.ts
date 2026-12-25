import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { resetServerData, serverOrigin, serverViewsDir, signInAs } from "../support/serverViews";

const token   = "browser-test";
const seeded  = "Test receipt 52";
const fixture = "http://127.0.0.1:3100/__test/";
const locked  = "Connect this source to view records.";
const toggle  = "Stay connected on this browser (up to 30 days)";
const reads   = "**/api/notification*";

const card      = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications"]' );
const savedNote = ( page: Page ) => card( page ).locator( "[data-saved-records]" );
const dialog    = ( page: Page ) => page.getByRole( "dialog", { name: "Live connection", exact: true } );
const settings  = ( page: Page ) => page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
const record    = ( page: Page, title = seeded ) => card( page ).getByText( title, { exact: true } ).first();

test.use( { baseURL: serverOrigin, viewport: { width: 1280, height: 900 } } );

test.beforeEach( async ( { page } ) => {
	await resetServerData();
	await page.request.post( `${ fixture }reset` );
	await signInAs( page.request, "viewer" );
} );

async function openDialog( page: Page ) {
	await card( page ).getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await expect( dialog( page ) ).toBeVisible();
}

async function connect( page: Page, { stay, value = token }: { stay: boolean; value?: string } ) {
	await openDialog( page );
	await dialog( page ).getByLabel( "Live source token", { exact: true } ).fill( value );
	await dialog( page ).getByLabel( toggle ).setChecked( stay );
	await dialog( page ).getByRole( "button", { name: "Connect live tables", exact: true } ).click();
	await expect( dialog( page ) ).toHaveCount( 0 );
}

async function openRemembered( page: Page ) {
	await page.goto( "/" );
	await connect( page, { stay: true } );
	await expect( record( page ) ).toBeVisible();
}

// A live table has records and says neither that they are saved nor that it needs a connection.
async function expectLive( page: Page ) {
	await expect( record( page ) ).toBeVisible();
	await expect( savedNote( page ) ).toHaveCount( 0 );
	await expect( card( page ).getByText( locked ) ).toHaveCount( 0 );
}

/** Everything this browser stores for the dashboard, as text. */
async function storedText( page: Page ) {
	return page.evaluate( async () => {
		const parts = [ JSON.stringify( { ...localStorage, ...sessionStorage } ), document.cookie ];
		for ( const { name } of await indexedDB.databases() ) {
			const database = await new Promise<IDBDatabase>( ( resolve, reject ) => {
				const open     = indexedDB.open( name! );
				open.onsuccess = () => resolve( open.result );
				open.onerror   = () => reject( open.error );
			} );
			for ( const store of database.objectStoreNames ) {
				parts.push(
					await new Promise<string>( ( resolve, reject ) => {
						const all     = database.transaction( store ).objectStore( store ).getAll();
						all.onsuccess = () => resolve( JSON.stringify( all.result ) );
						all.onerror   = () => reject( all.error );
					} )
				);
			}
			database.close();
		}
		return parts.join( "\n" );
	} );
}

test( "with the toggle off, which is the default, a reload forgets the token", async ( { page } ) => {
	await page.goto( "/" );
	await openDialog( page );
	await expect( dialog( page ).getByLabel( toggle ) ).not.toBeChecked();
	await expect( dialog( page ) ).toContainText( "The token stays in memory for this source." );
	await dialog( page ).getByRole( "button", { name: "Cancel", exact: true } ).click();
	await connect( page, { stay: false } );
	await expectLive( page );
	await page.reload();
	await expect( savedNote( page ) ).toBeVisible();
} );

test( "with the toggle on, a reload connects by itself and the token is only on the server", async ( {
	page,
} ) => {
	await openRemembered( page );
	const sent: string[] = [];
	page.on( "request", ( request ) => sent.push( JSON.stringify( request.headers() ) + request.postData() ) );
	await page.reload();
	await page.request.post( `${ fixture }add`, { data: { title: "Arrived while away" } } );
	await expectLive( page );
	await card( page ).getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( record( page, "Arrived while away" ) ).toBeVisible();

	expect( sent.length ).toBeGreaterThan( 0 );
	expect( sent.join( "\n" ) ).not.toContain( token );
	const stored = await storedText( page );
	expect( stored ).toContain( seeded );
	expect( stored ).not.toContain( token );
	for ( const file of [ "dashboard.sqlite", "dashboard.sqlite-wal" ] ) {
		const bytes = await readFile( path.join( serverViewsDir, file ) ).catch( () => Buffer.alloc( 0 ) );
		expect( bytes.includes( token ) ).toBe( false );
	}
} );

test( "Forget token in Workspace settings disconnects the source for good", async ( { page } ) => {
	await openRemembered( page );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const button = settings( page ).getByRole( "button", { name: "Forget token for Notifications (live)" } );
	await page.route( "**/api/source-tokens*", ( route ) => route.abort() );
	await button.click();
	await expect( settings( page ).getByRole( "alert" ) ).toContainText( "could not be removed" );
	await expect( button ).toBeFocused();

	await page.unroute( "**/api/source-tokens*" );
	await button.click();
	await expect( settings( page ).getByText( "The token for Notifications (live) was forgotten." ) ).toBeVisible();
	await expect( settings( page ).getByRole( "heading", { name: "Remembered live sources" } ) ).toBeFocused();
	await expect( button ).toHaveCount( 0 );
	await settings( page ).getByRole( "button", { name: "Done", exact: true } ).click();
	await page.reload();
	await expect( savedNote( page ) ).toBeVisible();
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await expect( settings( page ).getByText( "Remembered live sources" ) ).toHaveCount( 0 );
} );

test( "signing out forgets the token, also for the next sign-in", async ( { page } ) => {
	await openRemembered( page );
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await signInAs( page.request, "viewer" );
	const listed = page.waitForResponse( "**/api/source-tokens" );
	await page.goto( "/" );
	expect( ( await ( await listed ).json() ).sources ).toEqual( [] );
	await expect( card( page ).getByText( locked ) ).toBeVisible();
} );

test( "while the source is unreachable its saved records stay, and it connects once it is back", async ( {
	page,
} ) => {
	await openRemembered( page );
	await page.route( reads, ( route ) => route.fulfill( { status: 503, json: { code: "unavailable" } } ) );
	const tried = page.waitForResponse( reads );
	await page.reload();
	await tried;
	await expect( savedNote( page ) ).toBeVisible();
	await expect( record( page ) ).toBeVisible();
	await expect( card( page ).getByText( "Unable to load this dataset." ) ).toHaveCount( 0 );

	await page.unroute( reads );
	await page.evaluate( () => window.dispatchEvent( new Event( "online" ) ) );
	await expectLive( page );
} );

test( "a remembered token the source refuses is dropped, with its saved records", async ( { page } ) => {
	await openRemembered( page );
	await page.route( reads, ( route ) => route.fulfill( { status: 401, json: { code: "receiver_401" } } ) );
	await page.reload();
	await expect( page.getByText( /rejected this token/ ) ).toBeVisible();
	await expect( card( page ).getByText( locked ) ).toBeVisible();
	await page.unroute( reads );

	await connect( page, { stay: true, value: "wrong-token" } );
	await expect( page.getByText( /rejected this token/ ) ).toBeVisible();
	const listed = page.waitForResponse( "**/api/source-tokens" );
	await page.reload();
	expect( ( await ( await listed ).json() ).sources ).toEqual( [] );
	await expect( card( page ).getByText( locked ) ).toBeVisible();
} );

test( "a token that ends while the page is open keeps the saved records and asks again", async ( { page } ) => {
	await openRemembered( page );
	const scope = ( await ( await page.request.get( "/api/session" ) ).json() ).user.scope;
	// Another tab forgets it.
	await page.request.delete( "/api/source-tokens?source=configured-notification-receiver", {
		headers: { "X-Workspace-Scope": scope },
	} );
	await card( page ).getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect(
		card( page ).getByRole( "button", { name: "Connect live source", exact: true } ).first()
	).toBeVisible();
	await expect( page.getByText( /rejected this token/ ) ).toHaveCount( 0 );
	await page.reload();
	await expect( savedNote( page ) ).toBeVisible();
} );

test( "a token that cannot be saved keeps the dialog open; turning the toggle off still connects", async ( {
	page,
} ) => {
	await page.goto( "/" );
	await openDialog( page );
	await dialog( page ).getByLabel( "Live source token", { exact: true } ).fill( token );
	await dialog( page ).getByLabel( toggle ).check();
	await page.route( "**/api/source-tokens*", ( route ) => route.fulfill( { status: 500, json: {} } ) );
	const submit = dialog( page ).getByRole( "button", { name: "Connect live tables", exact: true } );
	await submit.click();
	await expect( dialog( page ).getByRole( "alert" ) ).toContainText( "The token could not be saved." );
	await expect( card( page ).getByText( locked ) ).toBeVisible();

	// The answer may have been lost after the token was stored, so it is removed before connecting without it.
	await dialog( page ).getByLabel( toggle ).uncheck();
	await submit.click();
	await expect( dialog( page ).getByRole( "alert" ) ).toContainText( "could not be removed" );
	await page.unroute( "**/api/source-tokens*" );
	await submit.click();
	await expect( dialog( page ) ).toHaveCount( 0 );
	await expectLive( page );
} );

test( "without accounts there is no toggle", async ( { page } ) => {
	await page.goto( "http://127.0.0.1:3101/" );
	await openDialog( page );
	await expect( dialog( page ).getByLabel( "Live source token", { exact: true } ) ).toBeVisible();
	await expect( dialog( page ).getByRole( "checkbox" ) ).toHaveCount( 0 );
} );
