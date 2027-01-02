import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { addFromMenu } from "../support/addMenu";

// Port 3106 is a public demo (DEMO=true). Every other server runs without the setting.
test.use( { baseURL: "http://127.0.0.1:3106" } );

const TITLE     = "Turn everyday records into a dashboard you own";
const DASHBOARD = "http://127.0.0.1:3101";

function dashboardReady( page: Page ) {
	return expect( page.getByRole( "button", { name: "Save view", exact: true } ) ).toBeEnabled();
}
async function controlledByServiceWorker( page: Page ) {
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
	} );
	await expect.poll( () => page.evaluate( () => !!navigator.serviceWorker.controller ) ).toBe( true );
}

test( "a new visitor sees the welcome page once, and the demo from then on", async ( { page, context } ) => {
	await page.goto( "/" );
	await expect( page ).toHaveURL( /\/welcome$/ );
	await expect( page.getByRole( "heading", { level: 1, name: TITLE } ) ).toBeVisible();

	await page.getByRole( "link", { name: "Try the demo" } ).first().click();
	await expect( page ).toHaveURL( /:3106\/$/ );
	await dashboardReady( page );

	const again = await context.newPage();
	await again.goto( "/" );
	await expect( again ).toHaveURL( /:3106\/$/ );
	await dashboardReady( again );

	// It is still there for anyone who asks for it.
	await again.goto( "/welcome" );
	await expect( again.getByRole( "heading", { level: 1, name: TITLE } ) ).toBeVisible();
} );

test( "the demo opens from the welcome page in a browser that keeps no cookies", async ( { page, context } ) => {
	await page.goto( "/" );
	await expect( page ).toHaveURL( /\/welcome$/ );
	await context.clearCookies();
	await page.getByRole( "link", { name: "Try the demo" } ).first().click();
	await expect( page ).toHaveURL( /:3106\/$/ );
	await dashboardReady( page );
} );

test( "importing SQLite and opening offline work after the welcome page", async ( {
	page,
	context,
}, testInfo ) => {
	const sqlitePath = testInfo.outputPath( "welcome.sqlite" );
	await mkdir( dirname( sqlitePath ), { recursive: true } );
	const database   = new DatabaseSync( sqlitePath );
	try {
		database.exec( `CREATE TABLE welcome_items (code TEXT, label TEXT);
			INSERT INTO welcome_items VALUES ('W-001', 'SQLite after welcome');` );
	} finally {
		database.close();
	}

	await page.goto( "/" );
	await expect( page ).toHaveURL( /\/welcome$/ );
	await page.getByRole( "link", { name: "Try the demo" } ).first().click();
	await dashboardReady( page );
	// The tour is offered on a first visit, and nothing else can be pressed while it is open.
	await page
		.getByRole( "region", { name: "Tour", exact: true } )
		.getByRole( "button", { name: "Skip" } )
		.click();
	await controlledByServiceWorker( page );

	// SQLite runs as WebAssembly, which only the dashboard's own page load allows.
	await addFromMenu( page, "Table" );
	const dialog = page.getByRole( "dialog", { name: "Add table", exact: true } );
	await dialog
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "welcome.sqlite",
			mimeType: "application/vnd.sqlite3",
			buffer: await readFile( sqlitePath ),
		} );
	await dialog.getByRole( "button", { name: /^SQLite table:/ } ).click();
	await dialog.getByRole( "menuitemradio", { name: "welcome_items", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	await expect( page.getByTitle( "SQLite after welcome", { exact: true } ) ).toBeVisible();

	await context.setOffline( true );
	await page.close();
	const offline = await context.newPage();
	await offline.goto( "/" );
	await dashboardReady( offline );
	await context.setOffline( false );
} );

test( "a format reads a message, and its payment joins the chart", async ( { page } ) => {
	await page.goto( "/welcome" );
	await expect( page.getByText( "204.00", { exact: true } ) ).toBeVisible();
	const add = page.getByRole( "button", { name: "Add to the chart below" } );

	await page.getByRole( "button", { name: "Parcel", exact: true } ).click();
	await expect( add ).toBeDisabled();
	await page.getByRole( "button", { name: "Bill", exact: true } ).click();
	await add.click();
	await page.getByRole( "link", { name: "See it in the chart" } ).click();

	const chart = page.getByRole( "group", { name: "Spending by merchant, in ringgit" } );
	await expect( chart.getByRole( "button", { name: /City Water/ } ) ).toHaveAttribute( "aria-pressed", "true" );
	await expect( page.getByText( "242.60", { exact: true } ) ).toBeVisible();

	await page.getByLabel( "Your format" ).fill( "Paid RM{amount" );
	await expect( page.getByText( "A curly bracket is missing its partner." ) ).toBeVisible();
} );

for ( const width of [ 360, 390, 768, 1280 ] ) {
	test( `nothing is cut off or scrolls sideways at ${ width } pixels`, async ( { page } ) => {
		await page.setViewportSize( { width, height: 800 } );
		await page.goto( "/welcome" );
		await expect( page.getByRole( "heading", { level: 1, name: TITLE } ) ).toBeVisible();
		const beyond = await page.evaluate( () => {
			const edge = document.documentElement.clientWidth;
			return [ ...document.querySelectorAll( "main *, header *, footer *" ) ]
				.filter( ( element ) => !element.closest( "pre, [role=group]" ) )
				.filter( ( element ) => element.getBoundingClientRect().right > edge + 1 )
				.map( ( element ) => `${ element.tagName } ${ element.textContent?.slice( 0, 30 ) }` );
		} );
		expect( beyond ).toEqual( [] );
	} );
}

test( "someone who asked for less motion gets the finished page", async ( { page } ) => {
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await page.goto( "/welcome" );
	await expect( page.getByRole( "row", { name: /Noodle House Food 18\.90/ } ) ).toBeVisible();
	await expect( page.getByRole( "button", { name: "Play again" } ) ).toHaveCount( 0 );
} );

test( "a shared link shows Rowboard's picture, and only the welcome page may be listed", async ( {
	request,
} ) => {
	// A link preview asks for the dashboard's address without a browser's headers.
	const shared  = await ( await request.get( "/" ) ).text();
	expect( shared ).toMatch( /<meta property="og:image" content="[^"]+link-preview[^"]+"/ );
	expect( shared ).toContain( '<meta name="robots" content="noindex, nofollow"/>' );
	const welcome = await ( await request.get( "/welcome" ) ).text();
	expect( welcome ).toContain( '<meta name="robots" content="index, follow"/>' );
	expect( await ( await request.get( `${ DASHBOARD }/` ) ).text() ).not.toContain( "og:image" );
} );

test( "without the setting there is no welcome page", async ( { page } ) => {
	const response = await page.goto( `${ DASHBOARD }/welcome` );
	expect( response?.status() ).toBe( 404 );
	await page.goto( `${ DASHBOARD }/` );
	await expect( page ).toHaveURL( `${ DASHBOARD }/` );
} );
