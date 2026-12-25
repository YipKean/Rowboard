import { expect, test, type Browser, type Locator } from "@playwright/test";
import { resetServerData, serverOrigin as origin, signInAs } from "../support/serverViews";

async function openWorkspace( browser: Browser ) {
	const context  = await browser.newContext( { baseURL: origin } );
	await signInAs( context.request );
	const page     = await context.newPage();
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	return { context, page, settings, name: settings.getByRole( "textbox", { name: "View name" } ) };
}

async function saveName( settings: Locator, value: string ) {
	await settings.getByRole( "textbox", { name: "View name" } ).fill( value );
	await settings.getByRole( "button", { name: "Save view" } ).click();
	await expect( settings.getByRole( "status" ) ).toHaveText(
		"Saved. Other devices get it the next time they open the dashboard."
	);
}

async function addSavedView( settings: Locator, name: string ) {
	await settings.getByRole( "button", { name: "Duplicate view" } ).click();
	await saveName( settings, name );
}

async function selectView( settings: Locator, name: string ) {
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await settings.getByRole( "menuitemradio", { name, exact: true } ).click();
	await expect( settings.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( name );
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "a late save keeps newer edits and does not show its notice on another view", async ( { browser } ) => {
	const { context, page, settings, name } = await openWorkspace( browser );
	await addSavedView( settings, "Second view" );
	await selectView( settings, "Overview" );
	await name.fill( "Pending save" );

	let releaseSave!: () => void;
	let saveStarted!: () => void;
	const paused       = new Promise<void>( ( resolve ) => {
		saveStarted = resolve;
	} );
	const saveResult   = new Promise<void>( ( resolve ) => {
		releaseSave = resolve;
	} );
	await page.route( "**/api/views", async ( route ) => {
		if ( route.request().method() !== "PUT" ) {
			await route.continue();
			return;
		}
		saveStarted();
		await saveResult;
		await route.continue();
	} );
	const saveResponse = page.waitForResponse(
		( response ) => response.url().endsWith( "/api/views" ) && response.request().method() === "PUT"
	);
	await settings.getByRole( "button", { name: "Save view" } ).click();
	await paused;
	await name.fill( "Pending save with newer edit" );
	await selectView( settings, "Second view" );
	releaseSave();
	const response     = await saveResponse;
	expect( response.ok() ).toBeTruthy();
	await expect( settings.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( "Second view" );
	await selectView( settings, "Pending save with newer edit" );
	await expect( name ).toHaveValue( "Pending save with newer edit" );
	await expect( settings.getByRole( "status" ) ).toHaveText( "Unsaved view changes" );
	await context.close();
} );

test( "deleting a saved view may select a draft but persists a saved active view", async ( { browser } ) => {
	const { context, page, settings, name } = await openWorkspace( browser );
	await addSavedView( settings, "Second view" );
	await settings.getByRole( "button", { name: "Duplicate view" } ).click();
	await expect( name ).toHaveValue( "Second view copy" );
	await selectView( settings, "Overview" );
	const remove                            = settings.getByRole( "button", { name: "Delete view" } );
	await remove.click();
	await expect( settings ).toContainText( "Datasets and annotations will be kept." );
	await remove.click();
	await expect( name ).toHaveValue( "Second view copy" );

	const saved    = await page.evaluate( async () => ( await fetch( "/api/views" ) ).json() );
	const active   = saved.config.views.find( ( view: { id: string } ) => view.id === saved.config.activeViewId );
	expect( active.name ).toBe( "Second view" );
	await page.reload();
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const reloaded = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await expect( reloaded.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( "Second view" );
	await context.close();
} );

test( "deleting the active view keeps the selected replacement active after reload", async ( { browser } ) => {
	const { context, page, settings, name } = await openWorkspace( browser );
	await addSavedView( settings, "Second view" );
	await addSavedView( settings, "Third view" );
	await selectView( settings, "Second view" );
	await selectView( settings, "Overview" );
	const remove                            = settings.getByRole( "button", { name: "Delete view" } );
	await remove.click();
	await expect( settings ).toContainText( "Datasets and annotations will be kept." );
	await remove.click();
	await expect( name ).toHaveValue( "Second view" );
	await page.reload();
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const reloaded                          = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await expect( reloaded.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( "Second view" );
	await context.close();
} );
