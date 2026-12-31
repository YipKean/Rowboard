import { expect, test, type Page } from "@playwright/test";
import { addFromMenu } from "../support/addMenu";
import { waitForSavedRecords } from "../support/savedLiveRecords";

// Port 3104 lists a second receiver, "Shop phone" on 3103, beside the first one on 3100.
const FIRST  = "http://127.0.0.1:3100/__test/";
const SHOP   = "http://127.0.0.1:3103/__test/";
const seeded = "Test receipt 52";

test.use( { baseURL: "http://127.0.0.1:3104", viewport: { width: 1280, height: 900 } } );

const firstCard = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications"]' );
const shopCard  = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications-shop"]' );
const locked    = "Connect this source to view records.";

async function connect( page: Page, card: ReturnType<typeof firstCard>, source: string, token: string ) {
	await card.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	const dialog = page.getByRole( "dialog", { name: "Live connection", exact: true } );
	await expect( dialog.getByRole( "button", { name: `Source: ${ source }` } ) ).toBeVisible();
	await dialog.getByLabel( "Live source token", { exact: true } ).fill( token );
	await dialog.getByRole( "button", { name: "Connect source", exact: true } ).click();
	await expect( dialog ).toHaveCount( 0 );
}

async function addShopTable( page: Page ) {
	await addFromMenu( page, "Table" );
	const dialog = page.getByRole( "dialog", { name: "Add table", exact: true } );
	await dialog.getByRole( "button", { name: /^Dataset:/ } ).click();
	await dialog.getByRole( "menuitemradio", { name: "Shop phone", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect( shopCard( page ) ).toBeVisible();
}

async function saveView( page: Page ) {
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();
}

async function openBoth( page: Page ) {
	await page.request.post( `${ FIRST }reset` );
	await page.request.post( `${ SHOP }reset` );
	await page.request.post( `${ SHOP }add`, { data: { title: "Sale at the shop", appName: "Shop till" } } );
	await page.goto( "/" );
	await addShopTable( page );
	await saveView( page );
	await connect( page, firstCard( page ), "Notifications (live)", "browser-test" );
	await expect( firstCard( page ).getByText( seeded, { exact: true } ).first() ).toBeVisible();
	await expect( shopCard( page ).getByText( locked ) ).toBeVisible();
	await connect( page, shopCard( page ), "Shop phone", "shop-test" );
	await expect( shopCard( page ).getByText( "Sale at the shop", { exact: true } ).first() ).toBeVisible();
	await waitForSavedRecords( page, 2 );
}

async function waitForServiceWorker( page: Page ) {
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
		if ( !navigator.serviceWorker.controller ) {
			await new Promise( ( resolve ) =>
				navigator.serviceWorker.addEventListener( "controllerchange", resolve, { once: true } )
			);
		}
	} );
}

test( "two live sources show side by side, and each token reaches only its own", async ( { page } ) => {
	await openBoth( page );
	await expect( firstCard( page ).getByText( "Sale at the shop", { exact: true } ) ).toHaveCount( 0 );

	// The first record's details come from its own source too.
	await shopCard( page )
		.getByRole( "row", { name: /Sale at the shop/ } )
		.getByRole( "button", { name: /Show details/ } )
		.click();
	await expect( shopCard( page ).getByText( "Synthetic added notification." ).first() ).toBeVisible();

	expect( await ( await page.request.get( `${ FIRST }tokens` ) ).json() ).toEqual( [ "Bearer browser-test" ] );
	expect( await ( await page.request.get( `${ SHOP }tokens` ) ).json() ).toEqual( [ "Bearer shop-test" ] );
	expect( await page.evaluate( () => JSON.stringify( { ...localStorage, ...sessionStorage } ) ) ).not.toMatch(
		/browser-test|shop-test|127\.0\.0\.1:310/
	);
} );

test( "a rejected token clears only its own source's saved records", async ( { page } ) => {
	await openBoth( page );
	await page.reload();
	await expect( firstCard( page ).locator( "[data-saved-records]" ) ).toBeVisible();
	await expect( shopCard( page ).locator( "[data-saved-records]" ) ).toBeVisible();

	await connect( page, shopCard( page ), "Shop phone", "browser-test" );
	await expect( shopCard( page ).getByText( locked ) ).toBeVisible();
	await expect( firstCard( page ).locator( "[data-saved-records]" ) ).toBeVisible();
	await waitForSavedRecords( page );
	await connect( page, firstCard( page ), "Notifications (live)", "browser-test" );
	await expect( firstCard( page ).locator( "[data-saved-records]" ) ).toHaveCount( 0 );
	await expect( firstCard( page ).getByText( seeded, { exact: true } ).first() ).toBeVisible();
	await expect( shopCard( page ).getByText( locked ) ).toBeVisible();
} );

test( "both sources reopen offline with their own saved records", async ( { page, context } ) => {
	await openBoth( page );
	await waitForServiceWorker( page );
	await context.setOffline( true );
	await page.close();
	const offline = await context.newPage();
	await offline.goto( "/" );
	await expect( firstCard( offline ).locator( "[data-saved-records]" ) ).toBeVisible();
	await expect( shopCard( offline ).locator( "[data-saved-records]" ) ).toBeVisible();
	await expect( firstCard( offline ).getByText( seeded, { exact: true } ).first() ).toBeVisible();
	await expect( firstCard( offline ).getByText( "Sale at the shop", { exact: true } ) ).toHaveCount( 0 );
	await expect( shopCard( offline ).getByText( "Sale at the shop", { exact: true } ).first() ).toBeVisible();
} );

test( "one source failing leaves the other live", async ( { page } ) => {
	await openBoth( page );
	await page.route( /source=shop/, ( route ) => route.fulfill( { status: 503, json: { code: "unavailable" } } ) );
	await page.request.post( `${ FIRST }add`, { data: { title: "Still arriving" } } );
	await shopCard( page ).getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( shopCard( page ).getByText( "Unable to load this dataset." ).first() ).toBeVisible();
	await firstCard( page ).getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( firstCard( page ).getByText( "Still arriving", { exact: true } ).first() ).toBeVisible();
	await expect( firstCard( page ).getByText( "Unable to load this dataset." ) ).toHaveCount( 0 );
} );

test( "a view hides while its source is gone from the settings, and returns with it", async ( { page } ) => {
	await page.goto( "/" );
	await addShopTable( page );
	await saveView( page );
	// A view with only a chart stays open without its source, so it has to say what is missing.
	await page.evaluate( () => {
		const key    = "general-data-dashboard.view-config.v1";
		const config = JSON.parse( localStorage.getItem( key )! );
		const chart  = {
			datasetId: "notifications-shop",
			mode: "summary",
			groupAxis: "x",
			group: { fieldId: "appName" },
			measure: { calc: "count" },
			filters: [],
		};
		config.views.push( {
			id: "shop-chart",
			name: "Shop chart",
			items: [ { kind: "chart", id: "shop-by-app", title: "Shop by app", span: "full", config: chart } ],
		} );
		localStorage.setItem( key, JSON.stringify( { ...config, activeViewId: "shop-chart" } ) );
	} );
	const chart = page.locator( "[data-chart-id]" );
	await page.reload();
	await expect( chart ).toContainText( "Connect this source to chart its records." );

	await page.route( "**/api/sources", ( route ) => route.fulfill( { json: { sources: [] } } ) );
	await page.reload();
	await expect( page.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
	await expect( chart.getByRole( "alert" ) ).toContainText( "This chart's dataset is no longer available." );

	await page.unroute( "**/api/sources" );
	await page.reload();
	await expect( chart ).toContainText( "Connect this source to chart its records." );
	await expect( page.getByText( /this device does not have/ ) ).toHaveCount( 0 );
	await page
		.getByRole( "navigation", { name: "Workspace" } )
		.getByRole( "button", { name: "Overview" } )
		.click();
	await expect( shopCard( page ) ).toBeVisible();
} );
