import { expect, test, type Page } from "@playwright/test";
import { addFromMenu } from "../support/addMenu";
import { waitForSavedRecords } from "../support/savedLiveRecords";

const liveCard   = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications"]' );
const savedNote  = ( page: Page ) => liveCard( page ).locator( "[data-saved-records]" );
const newestSeen = "Test receipt 52";

async function connectLive( page: Page, token = "browser-test" ) {
	await liveCard( page ).getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( token );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
}

async function waitForServiceWorker( page: Page ) {
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
		if ( navigator.serviceWorker.controller ) {
			return;
		}
		await new Promise( ( resolve ) =>
			navigator.serviceWorker.addEventListener( "controllerchange", resolve, { once: true } )
		);
	} );
}

// Moves every saved record's save time back, as if it were saved that many hours ago.
async function ageSavedRecords( page: Page, hours: number ) {
	await page.evaluate( async ( shift ) => {
		const database = await new Promise<IDBDatabase>( ( resolve, reject ) => {
			const open     = indexedDB.open( "general-data-dashboard.live-records.v1", 1 );
			open.onsuccess = () => resolve( open.result );
			open.onerror   = () => reject( open.error );
		} );
		await new Promise<void>( ( resolve, reject ) => {
			const tx          = database.transaction( "datasets", "readwrite" );
			const store       = tx.objectStore( "datasets" );
			const request     = store.getAll();
			request.onsuccess = () => {
				for ( const entry of request.result ) {
					for ( const saved of entry.records ) {
						saved.savedAt -= shift;
					}
					store.put( entry );
				}
			};
			tx.oncomplete     = () => resolve();
			tx.onerror        = () => reject( tx.error );
		} );
		database.close();
	}, hours * 3_600_000 );
}

async function loadLiveRecords( page: Page ) {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await connectLive( page );
	await expect( liveCard( page ).getByText( newestSeen, { exact: true } ).first() ).toBeVisible();
	await waitForSavedRecords( page );
}

test( "live records reopen offline as a labelled saved snapshot and go live again on connect", async ( {
	page,
	context,
} ) => {
	await loadLiveRecords( page );
	await waitForServiceWorker( page );
	await expect( savedNote( page ) ).toHaveCount( 0 );

	await context.setOffline( true );
	await page.close();
	const offline = await context.newPage();
	await offline.setViewportSize( { width: 1280, height: 900 } );
	await offline.goto( "/" );
	await expect( savedNote( offline ) ).toContainText( "Saved on this device" );
	await expect( liveCard( offline ).getByText( newestSeen, { exact: true } ).first() ).toBeVisible();
	await expect( liveCard( offline ) ).toContainText( "Connect the source to refresh" );
	await expect( liveCard( offline ).getByRole( "button", { name: "Load older", exact: true } ) ).toHaveCount( 0 );

	await context.setOffline( false );
	await offline.request.post( "http://127.0.0.1:3100/__test/add", { data: { title: "Arrived while away" } } );
	await connectLive( offline );
	await expect( liveCard( offline ).getByText( "Arrived while away", { exact: true } ).first() ).toBeVisible();
	await expect( savedNote( offline ) ).toHaveCount( 0 );
	await expect( liveCard( offline ) ).not.toContainText( "Connect the source to refresh" );
} );

test( "a rejected token deletes the saved records", async ( { page } ) => {
	await loadLiveRecords( page );
	await page.reload();
	await expect( savedNote( page ) ).toBeVisible();

	await connectLive( page, "wrong-token" );
	await expect( liveCard( page ).getByText( "Connect this source to view records." ) ).toBeVisible();
	await waitForSavedRecords( page, 0 );
	await page.reload();
	await expect( liveCard( page ).getByText( "Connect this source to view records." ) ).toBeVisible();
	await expect( savedNote( page ) ).toHaveCount( 0 );
} );

test( "saved records expire after the hours set in Workspace settings", async ( { page } ) => {
	await loadLiveRecords( page );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	const hours    = settings.getByLabel( "Keep for (hours)", { exact: true } );
	await expect( hours ).toHaveValue( "24" );
	await hours.fill( "3" );
	await hours.press( "Enter" );
	await expect( settings ).toBeVisible();
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();

	await ageSavedRecords( page, 2 );
	await page.reload();
	await expect( savedNote( page ) ).toBeVisible();

	await ageSavedRecords( page, 2 );
	await page.reload();
	await expect( liveCard( page ).getByText( "Connect this source to view records." ) ).toBeVisible();
	await expect( savedNote( page ) ).toHaveCount( 0 );

	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await expect( settings.getByLabel( "Keep for (hours)", { exact: true } ) ).toHaveValue( "3" );
} );

test( "a chart reads the saved records and says so", async ( { page } ) => {
	await loadLiveRecords( page );
	await addFromMenu( page, "Chart" );
	const dialog = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	for ( const [ label, option ] of [
		[ "Dataset", "Notifications (live)" ],
		[ "X axis", "App" ],
		[ "Y axis", "Count records" ],
	] ) {
		await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
		await page
			.getByRole( "menu", { name: label, exact: true } )
			.getByRole( "menuitemradio", { name: option, exact: true } )
			.click();
	}
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	const chart  = page.locator( "[data-chart-id]" );
	await expect( chart.getByText( "53 records match" ) ).toBeVisible();
	await expect( chart.locator( "[data-chart-partial]" ) ).toHaveCount( 0 );

	await page.reload();
	await expect( chart.getByText( "53 records match" ) ).toBeVisible();
	await expect( chart.locator( "[data-chart-partial]" ) ).toContainText( "Saved records, last" );
	await expect( chart.locator( "[data-chart-partial]" ) ).toContainText( "53 loaded" );
	await expect( liveCard( page ).getByRole( "button", { name: /^All\s*53\+/ } ) ).toBeVisible();

	await chart.getByRole( "button", { name: "Connect live source", exact: true } ).click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
	await expect( chart.locator( "[data-chart-partial]" ) ).toHaveCount( 0 );
	await expect( chart.locator( "[data-saved-records]" ) ).toHaveCount( 0 );
	await expect( chart.getByText( "53 records match" ) ).toBeVisible();
} );

test( "an open page drops saved records when they expire, without a reload", async ( { page } ) => {
	await page.clock.install( { time: new Date() } );
	await loadLiveRecords( page );
	await page.reload();
	await expect( savedNote( page ) ).toBeVisible();

	await page.clock.fastForward( "23:00:00" );
	await expect( savedNote( page ) ).toBeVisible();
	await page.clock.fastForward( "01:01:00" );
	await expect( liveCard( page ).getByText( "Connect this source to view records." ) ).toBeVisible();
	await expect( savedNote( page ) ).toHaveCount( 0 );
} );
