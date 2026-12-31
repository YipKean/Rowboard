import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";
import { resetServerData, serverOrigin } from "../support/serverViews";
import { desktopViewport, openEditor, openSettings, viewsFile } from "../support/viewDrafts";

type SavedView = { id: string; name: string; items: { id: string; datasetId?: string }[] };

const SAVED_ON_SERVER = "Saved. Other devices get it the next time they open the dashboard.";
const COPY_PREFIX     = "general-data-dashboard.view-working-copy.v1.";

async function savedViews(): Promise<SavedView[]> {
	try {
		return JSON.parse( await readFile( viewsFile, "utf8" ) ).views;
	} catch {
		return [];
	}
}

const names       = async () => ( await savedViews() ).map( ( view ) => view.name );
const saveButton  = ( page: Page ) => page.getByRole( "button", { name: "Save view", exact: true } );
const status      = ( page: Page, text: string ) => page.getByRole( "status" ).filter( { hasText: text } );
const panel       = ( page: Page ) => page.getByRole( "region", { name: "Not saved", exact: true } );
const panelButton = ( page: Page, name: string ) => panel( page ).getByRole( "button", { name, exact: true } );

/** The names in the unsaved copies this browser holds. */
function keptNames( page: Page ) {
	return page.evaluate(
		( prefix ) =>
			Object.keys( localStorage )
				.filter( ( key ) => key.startsWith( prefix ) )
				.map( ( key ) => JSON.parse( localStorage.getItem( key )! ).view.name as string ),
		COPY_PREFIX
	);
}

async function closeSettings( page: Page ) {
	await page
		.getByRole( "dialog", { name: "Workspace settings", exact: true } )
		.getByRole( "button", { name: "Done", exact: true } )
		.click();
	await dialogsClosed( page );
}

async function rename( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await closeSettings( page );
}

async function selectView( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await settings.getByRole( "menuitemradio", { name, exact: true } ).click();
	await closeSettings( page );
}

async function expectViews( page: Page, expected: string[] ) {
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await expect( settings.getByRole( "menuitemradio" ) ).toHaveText( expected );
	await page.keyboard.press( "Escape" );
	await closeSettings( page );
}

async function save( page: Page, confirmation = SAVED_ON_SERVER ) {
	await saveButton( page ).click();
	await expect( status( page, confirmation ) ).toBeVisible();
}

async function duplicateAs( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: "Duplicate view", exact: true } ).click();
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await closeSettings( page );
}

async function askToDelete( page: Page ) {
	const settings = await openSettings( page );
	const remove   = settings.getByRole( "button", { name: "Delete view", exact: true } );
	await remove.click();
	await expect( settings ).toContainText( "Datasets and annotations will be kept." );
	await remove.click();
	return settings;
}

/** Holds this page's view saves until `release`; `started` settles when the first one is sent. */
async function holdSaves( page: Page ) {
	let release!: () => void;
	let start!: () => void;
	const released = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	const started  = new Promise<void>( ( resolve ) => {
		start = resolve;
	} );
	await page.route( "**/api/views", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			start();
			await released;
		}
		await route.continue();
	} );
	return { started, release };
}

function countSaves( page: Page ) {
	const answers: number[] = [];
	page.on( "response", ( response ) => {
		if ( response.url().endsWith( "/api/views" ) && response.request().method() === "PUT" ) {
			answers.push( response.status() );
		}
	} );
	return answers;
}

/** Two signed-in editors on the saved views "Alpha" and "Beta", both showing "Beta". */
async function twoDevices( browser: Browser ) {
	const first  = await openEditor( browser, desktopViewport );
	await rename( first.page, "Alpha" );
	await save( first.page );
	await duplicateAs( first.page, "Beta" );
	await save( first.page );
	const second = await openEditor( browser, desktopViewport );
	await expectViews( second.page, [ "Alpha", "Beta" ] );
	return {
		a: first.page,
		b: second.page,
		close: async () => {
			await first.context.close();
			await second.context.close();
		},
	};
}

/** Device A saves "Alpha A" over the "Alpha" that B is editing as "Alpha B"; B then tries to save. */
async function collideOnAlpha( a: Page, b: Page ) {
	await selectView( a, "Alpha" );
	await rename( a, "Alpha A" );
	await selectView( b, "Alpha" );
	await rename( b, "Alpha B" );
	await save( a );
	await saveButton( b ).click();
	await expect( status( b, "Not saved. This view changed on another device or tab." ) ).toBeVisible();
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "two devices saving different views both keep theirs", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await selectView( a, "Alpha" );
		await rename( a, "Alpha A" );
		await rename( b, "Beta B" );
		await save( a );
		const answers = countSaves( b );
		await save( b );

		expect( answers ).toEqual( [ 409, 200 ] );
		expect( await names() ).toEqual( [ "Alpha A", "Beta B" ] );
		await expectViews( b, [ "Alpha A", "Beta B" ] );
		await expect( panel( b ) ).toHaveCount( 0 );
	} finally {
		await close();
	}
} );

test( "a view changed on two devices waits, and can be kept as a copy", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		const answers = countSaves( b );
		await collideOnAlpha( a, b );

		await expect( panel( b ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Alpha B" ] );
		await expect( panel( b ) ).toContainText(
			"This view was changed on another device or tab. Nothing was overwritten"
		);
		expect( await names() ).toEqual( [ "Alpha A", "Beta" ] );
		// Save stays focusable and sends nothing.
		await expect( saveButton( b ) ).toBeDisabled();
		await saveButton( b ).focus();
		await expect( saveButton( b ) ).toBeFocused();
		await saveButton( b ).press( "Enter" );
		expect( answers ).toEqual( [ 409 ] );

		// The choice survives a look at another view, which saves as usual.
		await selectView( b, "Beta" );
		await rename( b, "Beta B" );
		await save( b );
		await expect( panel( b ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Alpha B" ] );
		await selectView( b, "Alpha B" );

		await panelButton( b, "Keep mine as a copy" ).press( "Enter" );
		await expect( status( b, "Saved your changes as “Alpha B copy”." ) ).toBeFocused();
		await expect( panel( b ) ).toHaveCount( 0 );
		const views = await savedViews();
		expect( views.map( ( view ) => view.name ) ).toEqual( [ "Alpha A", "Beta B", "Alpha B copy" ] );
		expect( views[ 2 ].id ).not.toBe( views[ 0 ].id );
		expect( views[ 2 ].items[ 0 ].id ).not.toBe( views[ 0 ].items[ 0 ].id );
		await expectViews( b, [ "Alpha A", "Beta B", "Alpha B copy" ] );
		await expect.poll( () => keptNames( b ) ).toEqual( [] );
	} finally {
		await close();
	}
} );

test( "taking the newer version asks first, then lets go of the edit", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await collideOnAlpha( a, b );
		await expect.poll( () => keptNames( b ) ).toEqual( [ "Alpha B" ] );
		const opener   = panelButton( b, "Use the newer one" );
		const question = b.getByRole( "dialog", { name: "Use the newer one?", exact: true } );
		await opener.click();
		await expect( question ).toContainText( "Your unsaved changes to “Alpha B” will be lost." );
		await question.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect( opener ).toBeFocused();
		await expect.poll( () => keptNames( b ) ).toEqual( [ "Alpha B" ] );

		await opener.click();
		await question.getByRole( "button", { name: "Use the newer one", exact: true } ).click();
		await expect( status( b, "Your changes to “Alpha B” were discarded." ) ).toBeFocused();
		await expect( panel( b ) ).toHaveCount( 0 );
		await expect( saveButton( b ) ).toBeEnabled();
		await expectViews( b, [ "Alpha A", "Beta" ] );
		await expect.poll( () => keptNames( b ) ).toEqual( [] );
		expect( await names() ).toEqual( [ "Alpha A", "Beta" ] );
	} finally {
		await close();
	}
} );

test( "a view another device deleted can be kept as a new view or let go", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await rename( b, "Beta B" );
		await askToDelete( a );
		await expect.poll( names ).toEqual( [ "Alpha" ] );
		await closeSettings( a );
		await saveButton( b ).click();
		await expect( status( b, "Not saved. This view was deleted on another device or tab." ) ).toBeVisible();
		await expect( panel( b ) ).toContainText( "This view was deleted on another device or tab." );
		expect( await names() ).toEqual( [ "Alpha" ] );

		await panelButton( b, "Keep mine as a copy" ).click();
		await expect( status( b, "Saved your changes as “Beta B copy”." ) ).toBeFocused();
		expect( await names() ).toEqual( [ "Alpha", "Beta B copy" ] );
		await expectViews( b, [ "Alpha", "Beta B copy" ] );

		await selectView( b, "Alpha" );
		await rename( b, "Alpha B" );
		await a.reload();
		await selectView( a, "Alpha" );
		await askToDelete( a );
		await expect.poll( names ).toEqual( [ "Beta B copy" ] );
		await saveButton( b ).click();
		await panelButton( b, "Use the newer one" ).click();
		const question = b.getByRole( "dialog", { name: "Use the newer one?", exact: true } );
		await expect( question ).toContainText( "the view is removed here too" );
		await question.getByRole( "button", { name: "Use the newer one", exact: true } ).click();
		await expect( status( b, "the view was removed" ) ).toBeFocused();
		await expect( panel( b ) ).toHaveCount( 0 );
		await expectViews( b, [ "Beta B copy" ] );
		await expect.poll( () => keptNames( b ) ).toEqual( [] );
		expect( await names() ).toEqual( [ "Beta B copy" ] );
	} finally {
		await close();
	}
} );

test( "an edit made while a save is in flight stays, and saves without a conflict", async ( { browser } ) => {
	const { a, close } = await twoDevices( browser );
	try {
		await rename( a, "Beta one" );
		const held = await holdSaves( a );
		await saveButton( a ).click();
		await held.started;
		await expect( status( a, "Saving…" ) ).toBeVisible();
		await rename( a, "Beta two" );
		held.release();
		await expect( status( a, "Unsaved changes" ) ).toBeVisible();
		await expect.poll( names ).toEqual( [ "Alpha", "Beta one" ] );

		await save( a );
		expect( await names() ).toEqual( [ "Alpha", "Beta two" ] );
		await expect( panel( a ) ).toHaveCount( 0 );
		await expect.poll( () => keptNames( a ) ).toEqual( [] );
	} finally {
		await close();
	}
} );

test( "a delete asked for while a save is in flight removes what the save wrote", async ( { browser } ) => {
	const { a, close } = await twoDevices( browser );
	try {
		await rename( a, "Beta changed" );
		const held     = await holdSaves( a );
		const answers  = countSaves( a );
		await saveButton( a ).click();
		await held.started;
		const settings = await askToDelete( a );
		held.release();

		await expect.poll( names ).toEqual( [ "Alpha" ] );
		await expect( settings.getByRole( "textbox", { name: "View name", exact: true } ) ).toHaveValue( "Alpha" );
		expect( answers ).toEqual( [ 200, 200 ] );
		await closeSettings( a );
		await expectViews( a, [ "Alpha" ] );
		await expect.poll( () => keptNames( a ) ).toEqual( [] );
	} finally {
		await close();
	}
} );

test( "deleting a view another device changed shows the newer one and asks again", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await rename( a, "Beta newer" );
		await save( a );
		const settings = await askToDelete( b );

		await expect( settings.getByRole( "alert" ) ).toContainText(
			"Not deleted. This view changed on another device or tab."
		);
		await expect( settings.getByRole( "textbox", { name: "View name", exact: true } ) ).toHaveValue(
			"Beta newer"
		);
		expect( await names() ).toEqual( [ "Alpha", "Beta newer" ] );
		// The question has to be asked again: one press only opens it.
		await settings.getByRole( "button", { name: "Delete view", exact: true } ).click();
		expect( await names() ).toEqual( [ "Alpha", "Beta newer" ] );
		await settings.getByRole( "button", { name: "Delete view", exact: true } ).click();
		await expect.poll( names ).toEqual( [ "Alpha" ] );
	} finally {
		await close();
	}
} );

test( "views this device cannot open stay where they are through other saves", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		const response             = await a.request.get( `${ serverOrigin }/api/views` );
		const { revision, config } = await response.json();
		const hidden               = {
			...config.views[ 0 ],
			id: "view-elsewhere",
			name: "Elsewhere",
			items: [ { ...config.views[ 0 ].items[ 0 ], id: "table-elsewhere", datasetId: "imported-elsewhere" } ],
		};
		const views                = [ config.views[ 0 ], hidden, config.views[ 1 ] ];
		const seeded               = await a.request.put( `${ serverOrigin }/api/views`, {
			headers: { "X-View-Format": "2" },
			data: { baseRevision: revision, config: { ...config, views } },
		} );
		expect( seeded.ok() ).toBe( true );
		const stored               = JSON.stringify( ( await savedViews() )[ 1 ] );

		// Both pages read the views before the hidden one existed.
		await rename( b, "Beta B" );
		await save( b );
		await selectView( a, "Alpha" );
		await rename( a, "Alpha A" );
		await save( a );

		expect( await names() ).toEqual( [ "Alpha A", "Elsewhere", "Beta B" ] );
		expect( JSON.stringify( ( await savedViews() )[ 1 ] ) ).toBe( stored );
		await expect( status( a, "does not have" ) ).toContainText( "1 saved view uses data" );
	} finally {
		await close();
	}
} );

test( "a save whose answer was lost is acknowledged without writing twice", async ( { browser } ) => {
	const { a, close } = await twoDevices( browser );
	try {
		await duplicateAs( a, "Gamma" );
		const answers = countSaves( a );
		await a.route(
			"**/api/views",
			async ( route ) => {
				if ( route.request().method() !== "PUT" ) {
					await route.continue();
					return;
				}
				await route.fetch();
				await route.abort( "internetdisconnected" );
			},
			{ times: 1 }
		);
		await saveButton( a ).click();
		await expect( a.getByRole( "alert" ).filter( { hasText: "Could not save the view." } ) ).toBeVisible();
		await expect.poll( names ).toEqual( [ "Alpha", "Beta", "Gamma" ] );
		const written = await readFile( viewsFile, "utf8" );

		await save( a );
		expect( answers ).toEqual( [ 409 ] );
		expect( await readFile( viewsFile, "utf8" ) ).toBe( written );
		await expect.poll( () => keptNames( a ) ).toEqual( [] );
	} finally {
		await close();
	}
} );

test( "a draft kept offline over a version the page had not seen cannot be published over it", async ( {
	browser,
} ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await selectView( b, "Alpha" );
		await rename( b, "Alpha mine" );
		await selectView( a, "Alpha" );
		await rename( a, "Alpha A" );
		await save( a );

		await b.context().setOffline( true );
		await saveButton( b ).click();
		await expect( status( b, "Draft saved on this device." ) ).toBeVisible();
		await b.context().setOffline( false );
		await b.getByRole( "button", { name: "Review draft" } ).click();
		const review = b.getByRole( "dialog", { name: "Review Alpha mine", exact: true } );
		await expect( review ).toContainText( "Server view changed" );
		await expect( review.getByRole( "button", { name: "Publish draft" } ) ).toHaveCount( 0 );
		expect( await names() ).toEqual( [ "Alpha A", "Beta" ] );
	} finally {
		await close();
	}
} );

test( "a change the page already knows of pauses even offline, and a failed copy keeps both", async ( {
	browser,
} ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await selectView( b, "Alpha" );
		await rename( b, "Alpha mine" );
		await selectView( a, "Alpha" );
		await rename( a, "Alpha A" );
		await save( a );
		// Saving another view brings B up to date while its Alpha edit still starts from the old one.
		await selectView( b, "Beta" );
		await save( b );
		await selectView( b, "Alpha mine" );

		await b.context().setOffline( true );
		await saveButton( b ).click();
		await expect( status( b, "Not saved. This view changed on another device or tab." ) ).toBeVisible();
		await expect( b.getByRole( "button", { name: "Review draft" } ) ).toHaveCount( 0 );
		await panelButton( b, "Keep mine as a copy" ).click();
		await expect( panel( b ).getByRole( "alert" ) ).toContainText( "Could not save the view." );
		await expect( panel( b ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Alpha mine" ] );
		await expect.poll( () => keptNames( b ) ).toEqual( [ "Alpha mine" ] );

		await b.context().setOffline( false );
		await panelButton( b, "Keep mine as a copy" ).click();
		await expect( status( b, "Saved your changes as “Alpha mine copy”." ) ).toBeFocused();
		expect( await names() ).toEqual( [ "Alpha A", "Beta", "Alpha mine copy" ] );
	} finally {
		await close();
	}
} );

test( "a view edited while a draft publishes still saves, and the published view stays", async ( {
	browser,
} ) => {
	const { a, close } = await twoDevices( browser );
	try {
		await a.context().setOffline( true );
		await rename( a, "Beta offline" );
		await saveButton( a ).click();
		await expect( status( a, "Draft saved on this device." ) ).toBeVisible();
		await a.context().setOffline( false );

		const held   = await holdSaves( a );
		await a.getByRole( "button", { name: "Review draft" } ).click();
		const review = a.getByRole( "dialog", { name: "Review Beta offline", exact: true } );
		await review.getByRole( "button", { name: "Publish draft" } ).click();
		await held.started;
		await review.getByRole( "button", { name: "Close", exact: true } ).first().click();
		await dialogsClosed( a );
		await selectView( a, "Alpha" );
		await rename( a, "Alpha during publish" );
		// Asked for while the publish is still on its way, so it waits its turn.
		await saveButton( a ).click();
		held.release();

		await expect( status( a, SAVED_ON_SERVER ) ).toBeVisible();
		expect( await names() ).toEqual( [ "Alpha during publish", "Beta offline" ] );
		await expect( panel( a ) ).toHaveCount( 0 );
	} finally {
		await close();
	}
} );

test( "a restored edit of a view that changed before Save waits like any other", async ( { browser } ) => {
	const { a, b, close } = await twoDevices( browser );
	try {
		await selectView( b, "Alpha" );
		await rename( b, "Alpha mine" );
		await expect.poll( () => keptNames( b ) ).toEqual( [ "Alpha mine" ] );
		const context = b.context();
		await b.close();
		const page    = await context.newPage();
		await page.goto( "/" );
		await page.getByRole( "button", { name: "Restore", exact: true } ).click();
		await expect( status( page, "Restored your changes to “Alpha mine”." ) ).toBeVisible();

		await selectView( a, "Alpha" );
		await rename( a, "Alpha A" );
		await save( a );
		await saveButton( page ).click();
		await expect( status( page, "Not saved. This view changed on another device or tab." ) ).toBeVisible();
		await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Alpha mine" ] );
		expect( await names() ).toEqual( [ "Alpha A", "Beta" ] );
	} finally {
		await close();
	}
} );

test( "without a server, two tabs keep each other's views and ask about the same one", async ( { context } ) => {
	const localNames = ( page: Page ) =>
		page.evaluate( () => {
			const saved = JSON.parse( localStorage.getItem( "general-data-dashboard.view-config.v1" ) ?? "null" );
			return ( saved?.views ?? [] ).map( ( view: SavedView ) => view.name ) as string[];
		} );
	const saved      = "Saved this view in this browser.";
	// A tab in the background does not animate, so its dialogs never settle for a click.
	const use        = ( page: Page ) => page.bringToFront();
	const first      = await context.newPage();
	await first.goto( "/" );
	await rename( first, "Alpha" );
	await save( first, saved );
	await duplicateAs( first, "Beta" );
	await save( first, saved );
	const second     = await context.newPage();
	await second.goto( "/" );
	await expectViews( second, [ "Alpha", "Beta" ] );

	await use( first );
	await selectView( first, "Alpha" );
	await rename( first, "Alpha one" );
	await save( first, saved );
	await use( second );
	await rename( second, "Beta two" );
	await save( second, saved );
	expect( await localNames( second ) ).toEqual( [ "Alpha one", "Beta two" ] );

	// The second tab now shows "Alpha one". The first changes it again before the second saves its own edit.
	await selectView( second, "Alpha one" );
	await rename( second, "Alpha from two" );
	await use( first );
	await rename( first, "Alpha from one" );
	await save( first, saved );
	await use( second );
	await saveButton( second ).click();
	await expect( status( second, "Not saved. This view changed on another device or tab." ) ).toBeVisible();
	expect( await localNames( second ) ).toEqual( [ "Alpha from one", "Beta two" ] );
	await panelButton( second, "Keep mine as a copy" ).click();
	await expect( status( second, "Saved your changes as “Alpha from two copy”." ) ).toBeFocused();
	expect( await localNames( first ) ).toEqual( [ "Alpha from one", "Beta two", "Alpha from two copy" ] );
} );
