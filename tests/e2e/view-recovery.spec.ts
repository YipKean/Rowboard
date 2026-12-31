import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { resetServerData, signInAs } from "../support/serverViews";
import { desktopViewport, openEditor, openSettings, savedName, saveViewName } from "../support/viewDrafts";

const COPY_PREFIX = "general-data-dashboard.view-working-copy.v1.";

/** The view names in the copies this browser holds, for any account. */
function keptNames( page: Page ) {
	return page.evaluate(
		( prefix ) =>
			Object.keys( localStorage )
				.filter( ( key ) => key.startsWith( prefix ) )
				.map( ( key ) => JSON.parse( localStorage.getItem( key )! ).view.name as string )
				.sort(),
		COPY_PREFIX
	);
}

const panel  = ( page: Page ) => page.getByRole( "region", { name: "Changes you did not save", exact: true } );
const entry  = ( page: Page, name: string ) =>
	panel( page )
		.getByRole( "listitem" )
		.filter( { has: page.getByRole( "heading", { name, exact: true } ) } );
const result = ( page: Page, text: string ) => page.getByRole( "status" ).filter( { hasText: text } );

/** Whether leaving now would be asked about, without leaving. */
function asksFirst( page: Page ) {
	return page.evaluate( () => !window.dispatchEvent( new Event( "beforeunload", { cancelable: true } ) ) );
}

async function done( page: Page ) {
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	// The page stays inert until the closing dialog has left it.
	await expect( page.locator( "dialog[data-modal]" ) ).toHaveCount( 0 );
}

async function rename( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await done( page );
}

async function addView( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: "New view", exact: true } ).click();
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await done( page );
}

async function expectViews( page: Page, names: string[] ) {
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await expect( settings.getByRole( "menuitemradio" ) ).toHaveText( names );
	await page.keyboard.press( "Escape" );
	await done( page );
}

async function saveBase( page: Page, name: string ) {
	const settings = await saveViewName( page, name );
	await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
	await done( page );
}

/** Closes the page without its leave question, as a crash or a killed tab would, and opens a new one. */
async function closeAndReopen( context: BrowserContext, page: Page ) {
	await page.close();
	const next = await context.newPage();
	await next.setViewportSize( desktopViewport );
	await next.goto( "/" );
	return next;
}

/** Opens the page after another account signed in: it reads the old scope first, then reloads into the new one. */
async function openSwitched( page: Page ) {
	let loads = 0;
	page.on( "load", () => loads++ );
	await page.goto( "/" );
	await expect.poll( () => loads ).toBe( 2 );
}

async function discard( page: Page, name: string ) {
	await entry( page, name ).getByRole( "button", { name: "Discard", exact: true } ).click();
	await page
		.getByRole( "dialog", { name: "Discard these changes?", exact: true } )
		.getByRole( "button", { name: "Discard changes", exact: true } )
		.click();
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "views left unsaved are offered to the next page, restored one at a time and never published", async ( {
	browser,
} ) => {
	const { context, page: first } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( first, "Base view" );
		await rename( first, "Edited base" );
		const settings = await openSettings( first );
		await settings.getByRole( "button", { name: "Duplicate view", exact: true } ).click();
		await done( first );
		await addView( first, "Fresh view" );
		await expect.poll( () => keptNames( first ) ).toEqual( [ "Edited base", "Edited base copy", "Fresh view" ] );

		const page = await closeAndReopen( context, first );
		await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveCount( 3 );
		await expect( entry( page, "Fresh view" ) ).toContainText( "You left with unsaved changes at " );
		// Nothing is applied until the user says so.
		await expectViews( page, [ "Base view" ] );
		expect( await asksFirst( page ) ).toBe( false );

		await entry( page, "Fresh view" ).getByRole( "button", { name: "Restore", exact: true } ).press( "Enter" );
		await expect( result( page, "Restored your changes to “Fresh view”." ) ).toBeFocused();
		const dismiss = page.getByRole( "button", { name: "Dismiss restoration message" } );
		await expect( dismiss ).toHaveCount( 1 );
		await dismiss.click();
		await expect( result( page, "Restored your changes" ) ).toHaveCount( 0 );
		await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveCount( 2 );
		await expectViews( page, [ "Base view", "Fresh view" ] );
		expect( await asksFirst( page ) ).toBe( true );

		await page.clock.install();
		await entry( page, "Edited base" ).getByRole( "button", { name: "Restore", exact: true } ).click();
		await expect( result( page, "Restored your changes to “Edited base”." ) ).toBeFocused();
		await expect( dismiss ).toHaveCount( 1 );
		await page.clock.fastForward( 6000 );
		await expect( dismiss ).toHaveCount( 0 );
		await expect( result( page, "Restored your changes" ) ).toHaveCount( 0 );
		// The unchanged saved view takes its edit back under the same id.
		await expectViews( page, [ "Edited base", "Fresh view" ] );

		const opener   = entry( page, "Edited base copy" ).getByRole( "button", { name: "Discard", exact: true } );
		await opener.click();
		const question = page.getByRole( "dialog", { name: "Discard these changes?", exact: true } );
		await question.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect( opener ).toBeFocused();
		await discard( page, "Edited base copy" );
		await expect( result( page, "Discarded the changes to “Edited base copy”." ) ).toBeFocused();
		await expect( panel( page ) ).toHaveCount( 0 );
		await expect.poll( () => keptNames( page ) ).toEqual( [ "Edited base", "Fresh view" ] );
		expect( await savedName() ).toBe( "Base view" );

		// Saving one view lets go of its copy only.
		await page.getByRole( "button", { name: "Save view", exact: true } ).click();
		await expect.poll( savedName ).toBe( "Edited base" );
		await expect.poll( () => keptNames( page ) ).toEqual( [ "Fresh view" ] );

		await page.reload();
		await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Fresh view" ] );
	} finally {
		await context.close();
	}
} );

test( "a saved view that changed meanwhile is not overwritten: the edit comes back as a copy", async ( {
	browser,
} ) => {
	const { context, page: first } = await openEditor( browser, desktopViewport );
	const other                    = await openEditor( browser, desktopViewport );
	try {
		await saveBase( first, "Base view" );
		await rename( first, "Mine" );
		await expect.poll( () => keptNames( first ) ).toEqual( [ "Mine" ] );
		await first.close();
		await other.page.reload();
		await saveBase( other.page, "Theirs" );

		const page = await context.newPage();
		await page.goto( "/" );
		await entry( page, "Mine" ).getByRole( "button", { name: "Restore", exact: true } ).click();
		await expect(
			result( page, "restored as a new view, “Mine copy”. Nothing was overwritten." )
		).toBeFocused();
		await expect( page.getByRole( "button", { name: "Dismiss restoration message" } ) ).toHaveCount( 0 );
		await expectViews( page, [ "Theirs", "Mine copy" ] );
		await expect.poll( () => keptNames( page ) ).toEqual( [ "Mine copy" ] );
		expect( await savedName() ).toBe( "Theirs" );
	} finally {
		await context.close();
		await other.context.close();
	}
} );

test( "only the account that made an edit is offered it, and never a viewer", async ( { browser } ) => {
	const { context, page: first } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( first, "Base view" );
		await rename( first, "Editor only" );
		await expect.poll( () => keptNames( first ) ).toEqual( [ "Editor only" ] );
		await first.close();

		// The cookie changes under this browser; no sign-out removes the editor's copy.
		await signInAs( context.request, "owner" );
		const owner = await context.newPage();
		await openSwitched( owner );
		await addView( owner, "Owner only" );
		await expect.poll( () => keptNames( owner ) ).toEqual( [ "Editor only", "Owner only" ] );
		const page  = await closeAndReopen( context, owner );
		await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Owner only" ] );
		await page.close();

		await signInAs( context.request, "editor" );
		const back = await context.newPage();
		await openSwitched( back );
		await expect( panel( back ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Editor only" ] );
		await back.route( "**/api/session", async ( route ) => {
			const response = await route.fetch();
			const body     = await response.json();
			await route.fulfill( { response, json: { ...body, user: { ...body.user, role: "viewer" } } } );
		} );
		await back.reload();
		await expect( back.getByRole( "button", { name: "Save view", exact: true } ) ).toBeDisabled();
		await expect( panel( back ) ).toHaveCount( 0 );
		expect( await keptNames( back ) ).toEqual( [ "Editor only", "Owner only" ] );
	} finally {
		await context.close();
	}
} );

test( "another open tab's edit is not offered until that tab closes, and both edits are kept", async ( {
	browser,
} ) => {
	const { context, page: first } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( first, "Base view" );
		await addView( first, "Left earlier" );
		await expect.poll( () => keptNames( first ) ).toEqual( [ "Left earlier" ] );
		const open = await closeAndReopen( context, first );
		await rename( open, "From A" );
		await expect.poll( () => keptNames( open ) ).toEqual( [ "From A", "Left earlier" ] );

		const second = await context.newPage();
		await second.goto( "/" );
		await expect( panel( second ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Left earlier" ] );
		await rename( second, "From B" );
		await expect.poll( () => keptNames( second ) ).toEqual( [ "From A", "From B", "Left earlier" ] );
		await open.close();
		await second.close();

		const page = await context.newPage();
		await page.goto( "/" );
		await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveCount( 3 );
		await entry( page, "From A" ).getByRole( "button", { name: "Restore", exact: true } ).click();
		// This page now has its own edit of that view, so the other one comes back beside it.
		await entry( page, "From B" ).getByRole( "button", { name: "Restore", exact: true } ).click();
		await expect( result( page, "restored as a new view, “From B copy”." ) ).toBeVisible();
		await expectViews( page, [ "From A", "From B copy" ] );
		await expect.poll( () => keptNames( page ) ).toEqual( [ "From A", "From B copy", "Left earlier" ] );
	} finally {
		await context.close();
	}
} );

test( "without Web Locks an open tab's edit is offered, and discarding it never loses that tab's edit", async ( {
	browser,
} ) => {
	const { context, page: first } = await openEditor( browser, desktopViewport );
	try {
		await context.addInitScript( () => {
			Object.defineProperty( Navigator.prototype, "locks", { configurable: true, get: () => undefined } );
		} );
		await first.reload();
		await saveBase( first, "Base view" );
		await rename( first, "Still open" );
		await expect.poll( () => keptNames( first ) ).toEqual( [ "Still open" ] );
		const second = await context.newPage();
		await second.goto( "/" );
		await expect( entry( second, "Still open" ) ).toBeVisible();

		await discard( second, "Still open" );
		await expect( result( second, "Discarded the changes to “Still open”." ) ).toBeVisible();
		// The open tab stores its edit again, as a new generation.
		await expect.poll( () => keptNames( first ) ).toEqual( [ "Still open" ] );
		await expect( entry( second, "Still open" ) ).toBeVisible();
		await expectViews( first, [ "Still open" ] );

		// The second tab saves the very edit the open tab holds. The copy is tidied away once, not forever.
		await rename( second, "Still open" );
		await second.getByRole( "button", { name: "Save view", exact: true } ).click();
		await expect( entry( second, "Still open" ) ).toHaveCount( 0 );
		await second.waitForTimeout( 500 );
		const events = await second.evaluate(
			() =>
				new Promise<number>( ( resolve ) => {
					let seen = 0;
					window.addEventListener( "storage", () => seen++ );
					setTimeout( () => resolve( seen ), 1000 );
				} )
		);
		expect( events ).toBe( 0 );
	} finally {
		await context.close();
	}
} );

test( "views kept in this browser only: a blank name, a saved copy, and entries that cannot be used", async ( {
	page: first,
	context,
} ) => {
	await first.setViewportSize( desktopViewport );
	await first.goto( "/" );
	await rename( first, "Local base" );
	await first.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect(
		first.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
	await rename( first, "Local edit" );
	await addView( first, "" );
	await expect.poll( () => keptNames( first ) ).toEqual( [ "-", "Local edit" ] );
	await first.evaluate( ( prefix ) => {
		const stored                    = Object.keys( localStorage ).find( ( key ) => key.startsWith( prefix ) )!;
		const value                     = JSON.parse( localStorage.getItem( stored )! );
		const writer                    = "11111111-2222-4333-8444-555555555555";
		// A copy whose data this device does not have, and one that cannot be read.
		value.view.id                   = "elsewhere";
		value.view.name                 = "Other data";
		value.view.items[ 0 ].datasetId = "upload-not-here";
		value.base                      = null;
		delete value.blanks;
		localStorage.setItem( `${ prefix }elsewhere.${ writer }`, JSON.stringify( value ) );
		localStorage.setItem( `${ prefix }broken.${ writer }`, "{not json" );
	}, COPY_PREFIX );

	const page = await closeAndReopen( context, first );
	await expect( panel( page ).getByRole( "heading", { level: 3 } ) ).toHaveCount( 3 );
	await expect( entry( page, "Other data" ) ).toContainText( "This device does not have data this view uses." );
	await expect( entry( page, "Other data" ).getByRole( "button", { name: "Restore" } ) ).toHaveCount( 0 );
	await expect( panel( page ) ).toContainText( "1 kept change cannot be read." );
	await panel( page ).getByRole( "button", { name: "Remove", exact: true } ).click();
	await page
		.getByRole( "dialog", { name: "Remove what cannot be read?", exact: true } )
		.getByRole( "button", { name: "Remove", exact: true } )
		.click();
	await expect( result( page, "Removed the entries that could not be read." ) ).toBeFocused();
	await expect( panel( page ) ).not.toContainText( "cannot be read" );

	await entry( page, "Untitled view" ).getByRole( "button", { name: "Restore", exact: true } ).click();
	await expect(
		( await openSettings( page ) ).getByRole( "textbox", { name: "View name", exact: true } )
	).toHaveValue( "" );
	await done( page );

	// Another tab saves the very edit that was left, so there is nothing left to offer.
	const second = await context.newPage();
	await second.goto( "/" );
	await rename( second, "Local edit" );
	await second.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( entry( page, "Local edit" ) ).toHaveCount( 0 );
	await page.reload();
	await expect( entry( page, "Other data" ) ).toBeVisible();
	await expect( entry( page, "Local edit" ) ).toHaveCount( 0 );
	expect( await keptNames( page ) ).not.toContain( "Local edit" );
} );

test( "a browser that cannot keep a copy says so, and leaving still asks", async ( { page, context } ) => {
	await context.addInitScript( ( prefix ) => {
		const write               = Storage.prototype.setItem;
		Storage.prototype.setItem = function ( key, value ) {
			if ( key.startsWith( prefix ) && !sessionStorage.getItem( "storage-back" ) ) {
				throw new DOMException( "Full", "QuotaExceededError" );
			}
			write.call( this, key, value );
		};
	}, COPY_PREFIX );
	await page.goto( "/" );
	const warning = page.getByRole( "alert" ).filter( { hasText: "could not keep a copy of your unsaved view" } );
	await page.clock.install();
	await expect( warning ).toHaveCount( 0 );
	await rename( page, "Only in this page" );

	await expect( warning ).toBeVisible();
	await page.clock.fastForward( 7000 );
	await expect( warning ).toBeVisible();
	await expectViews( page, [ "Only in this page" ] );
	expect( await asksFirst( page ) ).toBe( true );
	expect( await keptNames( page ) ).toEqual( [] );

	await page.evaluate( () => sessionStorage.setItem( "storage-back", "1" ) );
	await rename( page, "Kept after all" );
	await expect( warning ).toHaveCount( 0 );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Kept after all" ] );
} );

test( "pinned views keep their order across a reload, and none stays none", async ( { page } ) => {
	await page.setViewportSize( desktopViewport );
	await page.goto( "/" );
	const pins   = page
		.getByRole( "complementary", { name: "Workspace sidebar" } )
		.getByRole( "group", { name: "Pinned views" } );
	await expect( pins.getByRole( "button" ) ).toHaveText( [ "Overview" ] );
	await rename( page, "Overview" );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	for ( const name of [ "Orders", "Returns" ] ) {
		await addView( page, name );
		await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	}
	const more   = page.getByRole( "button", { name: "… More", exact: true } );
	const picker = page.getByRole( "dialog", { name: "Choose a view" } );
	await more.click();
	await picker.getByRole( "button", { name: "Pin Returns" } ).click();
	await page.keyboard.press( "Escape" );
	await expect( pins.getByRole( "button" ) ).toHaveText( [ "Overview", "Returns" ] );
	await page.reload();
	await expect( pins.getByRole( "button" ) ).toHaveText( [ "Overview", "Returns" ] );

	await more.click();
	for ( const name of [ "Overview", "Returns" ] ) {
		await picker.getByRole( "button", { name: `Unpin ${ name }` } ).click();
	}
	await page.keyboard.press( "Escape" );
	await page.reload();
	await expect( page.getByRole( "button", { name: /^Returns \d/ } ) ).toBeVisible();
	await expect( pins.getByRole( "button" ) ).toHaveCount( 0 );
} );

test( "the panel stays within a 320px phone, with full-size buttons", async ( { browser } ) => {
	const { context, page: first } = await openEditor( browser, { width: 390, height: 844 } );
	try {
		await rename( first, "A view with a long name that has to wrap on a narrow phone screen" );
		await expect.poll( () => keptNames( first ) ).toHaveLength( 1 );
		await first.close();
		const page  = await context.newPage();
		await page.setViewportSize( { width: 320, height: 640 } );
		await page.goto( "/" );
		await expect( panel( page ) ).toBeVisible();
		await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 320 );
		for ( const name of [ "Restore", "Discard" ] ) {
			const box = await panel( page ).getByRole( "button", { name, exact: true } ).boundingBox();
			expect( box?.height ).toBeGreaterThanOrEqual( 44 );
		}
		await panel( page ).getByRole( "button", { name: "Restore", exact: true } ).click();
		const toast = result( page, "Restored your changes" );
		await expect( toast ).toHaveCSS( "position", "fixed" );
		await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 320 );
		await toast.getByRole( "button", { name: "Dismiss restoration message" } ).click();
		await expect( toast ).toHaveCount( 0 );
	} finally {
		await context.close();
	}
} );
