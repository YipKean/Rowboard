import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { connect, editor, openAs, openScreen, RECEIPT, RECEIVER, screen } from "../support/messageFormats";
import { resetServerData, serverOrigin as origin } from "../support/serverViews";
import { viewsFile } from "../support/viewDrafts";

/** Whether leaving now would be asked about, without leaving. */
function asksFirst( page: Page ) {
	return page.evaluate( () => !window.dispatchEvent( new Event( "beforeunload", { cancelable: true } ) ) );
}

/** Starts to leave, expects the browser's own question, and stays. */
async function stays( page: Page, leave: () => Promise<unknown> ) {
	const asked   = page.waitForEvent( "dialog" );
	const leaving = leave();
	const dialog  = await asked;
	expect( dialog.type() ).toBe( "beforeunload" );
	await dialog.dismiss();
	await leaving;
}

async function reloadsWithoutAsking( page: Page ) {
	const asked: string[] = [];
	const answer          = ( dialog: { type: () => string; accept: () => Promise<void> } ) => {
		asked.push( dialog.type() );
		void dialog.accept();
	};
	page.on( "dialog", answer );
	await page.reload();
	page.off( "dialog", answer );
	expect( asked ).toEqual( [] );
}

async function openSettings( page: Page ) {
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	return page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
}

async function close( dialog: Locator, button = "Done" ) {
	await dialog.getByRole( "button", { name: button, exact: true } ).click();
	await expect( dialog ).toBeHidden();
}

async function renameView( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await close( settings );
}

async function savedViewNames() {
	try {
		const saved = JSON.parse( await readFile( viewsFile, "utf8" ) );
		return ( saved.views as { name: string }[] ).map( ( view ) => view.name );
	} catch {
		return [];
	}
}

const viewSwitcher = ( page: Page ) => page.getByRole( "navigation", { name: "Saved views", exact: true } );

test.beforeEach( async ( { request } ) => {
	await resetServerData();
	await request.post( `${ RECEIVER }reset` );
	await request.post( `${ RECEIVER }add`, { data: { title: "Payment", text: RECEIPT } } );
} );

test( "an edit to a view that is not on screen asks before a reload, Accounts and Back", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "owner" );
	// Back then has a page to go to.
	await page.goto( "/accounts" );
	await page.getByRole( "link", { name: "Back to the dashboard", exact: true } ).click();
	const settings          = await openSettings( page );
	await settings.getByRole( "button", { name: "New view", exact: true } ).click();
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Second view" );
	await settings.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect.poll( savedViewNames ).toEqual( [ "Overview", "Second view" ] );
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await settings.getByRole( "menuitemradio", { name: "Overview", exact: true } ).click();
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Overview draft" );
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await settings.getByRole( "menuitemradio", { name: "Second view", exact: true } ).click();
	await close( settings );

	await stays( page, () => page.evaluate( () => window.location.reload() ) );
	await stays( page, () => page.getByRole( "link", { name: "Accounts", exact: true } ).click() );
	await stays( page, () => page.evaluate( () => window.history.back() ) );
	await expect( page ).toHaveURL( `${ origin }/` );
	await expect( viewSwitcher( page ).getByRole( "button", { name: /^Overview draft/ } ) ).toBeVisible();
	await context.close();
} );

test( "the sign-in link asks a signed-out visitor about view edits", async ( { browser } ) => {
	const context = await browser.newContext( { baseURL: origin } );
	const page    = await context.newPage();
	await page.goto( "/" );
	await renameView( page, "Not saved" );
	await stays( page, () => page.getByRole( "link", { name: "Sign in", exact: true } ).click() );
	await expect( page ).toHaveURL( `${ origin }/` );
	await expect( viewSwitcher( page ).getByRole( "button", { name: /^Not saved/ } ) ).toBeVisible();
	await context.close();
} );

test( "a clean page, an untouched dialog, a saved view and a viewer leave without a question", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "editor" );
	await close( await openSettings( page ) );
	await reloadsWithoutAsking( page );

	await page.getByRole( "button", { name: "Add field", exact: true } ).first().click();
	await expect( page.getByRole( "dialog" ) ).toBeVisible();
	await reloadsWithoutAsking( page );

	await renameView( page, "Renamed" );
	await expect.poll( () => asksFirst( page ) ).toBe( true );
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect.poll( savedViewNames ).toEqual( [ "Renamed" ] );
	await close( settings );
	await expect.poll( () => asksFirst( page ) ).toBe( false );
	await reloadsWithoutAsking( page );
	await context.close();

	const viewer = await openAs( browser, "viewer" );
	await renameView( viewer.page, "Only looked at" );
	await expect( viewSwitcher( viewer.page ).getByRole( "button", { name: /^Only looked at/ } ) ).toBeVisible();
	await reloadsWithoutAsking( viewer.page );
	await viewer.context.close();
} );

test( "each editor asks while it holds a draft, and stops once the draft is gone or undone", async ( {
	page,
} ) => {
	const asks = ( expected: boolean ) => expect.poll( () => asksFirst( page ) ).toBe( expected );
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Save view", exact: true } ) ).toBeEnabled();
	await asks( false );

	// The new field dialog.
	await page.getByRole( "button", { name: "Add field", exact: true } ).first().click();
	const field = page.getByRole( "dialog" );
	await asks( false );
	await field.getByLabel( "Field name", { exact: true } ).fill( "Note" );
	await asks( true );
	await field.getByLabel( "Field name", { exact: true } ).fill( "" );
	await asks( false );
	await field.getByLabel( "Field name", { exact: true } ).fill( "Note" );
	await close( field, "Cancel" );
	await asks( false );

	// Table settings: text that is only saved when the box is left.
	await page.getByRole( "button", { name: "Edit table", exact: true } ).first().click();
	const table = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await asks( false );
	await table.locator( "summary" ).filter( { hasText: "Table settings" } ).click();
	for ( const label of [ "Table title", "Visible rows" ] ) {
		const box    = table.getByLabel( label, { exact: true } );
		const before = await box.inputValue();
		await box.fill( "7" );
		await asks( true );
		await box.fill( before );
		await asks( false );
	}

	// A pre-filter.
	await table.getByRole( "button", { name: "Add pre-filter", exact: true } ).click();
	await asks( false );
	await table.getByLabel( "Filter name", { exact: true } ).fill( "Large" );
	await asks( true );
	await table.getByLabel( "Filter name", { exact: true } ).fill( "" );
	await asks( false );
	await page.reload();

	// A chart.
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const chart = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await asks( false );
	await chart.getByLabel( "Chart title" ).fill( "Spend" );
	await asks( true );
	await close( chart, "Cancel" );
	await asks( false );

	// An import, from the moment a file is chosen.
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const importer = page.getByRole( "dialog" );
	await asks( false );
	await importer
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "rows.json",
			mimeType: "application/json",
			buffer: Buffer.from( JSON.stringify( [ { code: "001", merchant: "Cafe" } ] ) ),
		} );
	await asks( true );
	await page.keyboard.press( "Escape" );
	await expect( importer ).toBeHidden();
	await asks( false );

	// Lookups: a new list's name, list JSON, and the list editor.
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await asks( false );
	await page.getByLabel( "Lookup name" ).fill( "Kinds" );
	await asks( true );
	await page.getByLabel( "Lookup name" ).fill( "" );
	await asks( false );
	await page.getByText( "Create from JSON", { exact: true } ).click();
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill( "{" );
	await asks( true );
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill( "" );
	await asks( false );
	await page.getByLabel( "Lookup name" ).fill( "Kinds" );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	await asks( false );
	await page.getByRole( "button", { name: "Edit Kinds", exact: true } ).click();
	const list = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await asks( false );
	await list.getByLabel( /Add values/ ).fill( "Tea" );
	await asks( true );
	await list.getByLabel( /Add values/ ).fill( "" );
	await asks( false );
} );

test( "Message formats keeps asking while its draft is hidden behind a view", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	await connect( page );
	await openScreen( page );
	const asks = ( expected: boolean ) => expect.poll( () => asksFirst( page ) ).toBe( expected );
	const show = () =>
		page
			.getByRole( "group", { name: "Pinned views", exact: true } )
			.getByRole( "button", { name: "Overview" } )
			.click();

	await screen( page ).getByRole( "button", { name: "Add group", exact: true } ).click();
	await asks( false );
	await screen( page ).getByLabel( "Group name" ).fill( "Shops" );
	await asks( true );
	await screen( page ).getByRole( "button", { name: "Cancel", exact: true } ).click();
	await asks( false );

	await screen( page ).getByRole( "button", { name: "Add format", exact: true } ).click();
	await asks( false );
	await editor( page ).getByLabel( "How the message is worded" ).fill( "Paid RM{amount}" );
	await asks( true );
	await show();
	await expect( screen( page ) ).toBeHidden();
	await asks( true );
	await stays( page, () => page.evaluate( () => window.location.reload() ) );
	await openScreen( page );
	await expect( editor( page ).getByLabel( "How the message is worded" ) ).toHaveValue( "Paid RM{amount}" );
	await editor( page ).getByRole( "button", { name: "Cancel", exact: true } ).click();
	await asks( false );
} );
