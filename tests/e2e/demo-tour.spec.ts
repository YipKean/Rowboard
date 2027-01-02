import { expect, test, type Page } from "@playwright/test";

// Port 3106 is a public demo (DEMO=true), which a browser without any storage opens as a new visitor.
test.use( { baseURL: "http://127.0.0.1:3106", storageState: { cookies: [], origins: [] } } );

const tourBar = ( page: Page ) => page.getByRole( "region", { name: "Tour", exact: true } );

async function openDemo( page: Page ) {
	await page.goto( "/" );
	await expect( page ).toHaveURL( /\/welcome$/ );
	await page.getByRole( "link", { name: "Try the demo" } ).first().click();
	await expect( page ).toHaveURL( /:3106\/$/ );
	await expect( tourBar( page ) ).toBeVisible();
}

for ( const viewport of [
	{ width: 1280, height: 900 },
	{ width: 390, height: 844 },
] ) {
	test( `a new visitor goes from the welcome page through the whole tour, ${ viewport.width } wide`, async ( {
		page,
	} ) => {
		const saves: string[] = [];
		page.on( "request", ( request ) => {
			if ( request.method() !== "GET" ) {
				saves.push( `${ request.method() } ${ request.url() }` );
			}
		} );
		await page.setViewportSize( viewport );
		await openDemo( page );
		await expect( page.locator( "[data-chart-id]" ) ).toContainText( "Spending by category, past 30 days" );
		const bar             = tourBar( page );
		const next            = ( name: string ) => bar.getByRole( "button", { name, exact: true } ).click();
		const press           = ( mark: string ) => page.locator( `[data-tour="${ mark }"]:visible` ).first().click();
		const category        = page
			.locator( '[data-tour="category"][data-tour-record="demo-bank-message"]:visible' )
			.first();

		await next( "Start" );
		await press( "field-amount" );
		await press( "field-merchant" );
		await press( "save-format" );
		await press( "open-view" );

		await expect( page.getByText( "RM 14.90" ).filter( { visible: true } ).first() ).toBeVisible();
		await category.click();
		await press( "create-category" );
		await press( "save-rule" );
		await expect( category ).toContainText( "Coffee" );
		await next( "Next" );

		await page.locator( "[data-chart-expand]:visible" ).first().click();
		await page.locator( 'dialog[open] [data-chart-key="value:Coffee"]' ).click();
		await expect( page.locator( "dialog[open] [data-chart-records]" ) ).toContainText( "4 records" );
		await next( "Done" );
		await expect( bar ).toHaveCount( 0 );
		expect( saves ).toEqual( [] );

		// It stays in this browser, and the tour is not offered a second time.
		await page.reload();
		await expect( category ).toContainText( "Coffee" );
		await expect( bar ).toHaveCount( 0 );
	} );
}

test( "a server that is no demo keeps its first view and offers no tour", async ( { page } ) => {
	await page.goto( "http://127.0.0.1:3101/" );
	await expect( page.getByRole( "button", { name: "Connect live source", exact: true } ) ).toBeVisible();
	await expect( page.getByText( "Spending (demo)" ) ).toHaveCount( 0 );
	await expect( tourBar( page ) ).toHaveCount( 0 );
} );
