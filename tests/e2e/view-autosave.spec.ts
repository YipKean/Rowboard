import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";
import { resetServerData, serverOrigin, signInAs } from "../support/serverViews";
import { desktopViewport, openSettings, phoneViewport, viewsFile } from "../support/viewDrafts";

const PREFERENCE  = "general-data-dashboard.view-autosave.v1";
const COPY_PREFIX = "general-data-dashboard.view-working-copy.v1.";

// The real default: autosave on.
test.use( { storageState: { cookies: [], origins: [] } } );

type SavedItem  = { datasetId?: string; visibleRows?: number; reviewFieldIds?: string[] };
type SavedViews = { activeViewId: string; views: { id: string; name: string; items: SavedItem[] }[] };

async function savedViews(): Promise<SavedViews["views"]> {
	try {
		return ( JSON.parse( await readFile( viewsFile, "utf8" ) ) as SavedViews ).views;
	} catch {
		return [];
	}
}

const names = async () => ( await savedViews() ).map( ( view ) => view.name );

async function savedRows() {
	const items = ( await savedViews() )[ 0 ]?.items ?? [];
	return items.find( ( item ) => item.datasetId === "demo-field-notes" )?.visibleRows;
}

// What the header says, and the part of it read out: trouble only.
const pill     = ( page: Page ) => page.locator( "header p[data-automatic]" );
const spoken   = ( page: Page ) => page.locator( "header span[role='status']" );
const undo     = ( page: Page ) => page.getByRole( "button", { name: "Undo view change", exact: true } );
const saveView = ( page: Page ) => page.getByRole( "button", { name: "Save view", exact: true } );
const leftList = ( page: Page ) => page.getByRole( "region", { name: "Changes you did not save", exact: true } );
const demo     = ( page: Page ) => page.locator( "[data-dataset-id='demo-field-notes']" ).first();

async function open( browser: Browser, { clock = false, viewport = desktopViewport } = {} ) {
	const context = await browser.newContext( { baseURL: serverOrigin, viewport } );
	await signInAs( context.request, "editor" );
	if ( clock ) {
		await context.clock.install();
	}
	return { context, page: await visit( context ) };
}

async function visit( context: BrowserContext ) {
	const page   = await context.newPage();
	const loaded = page.waitForResponse( ( response ) => response.url().endsWith( "/api/views" ) );
	await page.goto( "/" );
	await loaded;
	await expect( demo( page ).getByRole( "button", { name: "Edit table", exact: true } ) ).toBeEnabled();
	return page;
}

/** From here on time moves only when the test moves it. */
async function stopClock( page: Page ) {
	await page.clock.pauseAt( ( await page.evaluate( () => Date.now() ) ) + 5000 );
}

/** Moves the clock on until `read` gives `expected`: an answer from the server may start another wait. */
async function pass<T>( page: Page, read: () => Promise<T>, expected: T ) {
	await expect
		.poll( async () => {
			await page.clock.runFor( 2000 );
			return read();
		} )
		.toEqual( expected );
}

/** Every views write this page sends. */
function writes( page: Page ) {
	const sent: SavedViews[] = [];
	page.on( "request", ( request ) => {
		if ( request.url().endsWith( "/api/views" ) && request.method() === "PUT" ) {
			sent.push( request.postDataJSON().config );
		}
	} );
	return sent;
}

function dropWrites( page: Page ) {
	return page.route( "**/api/views", ( route ) =>
		route.request().method() === "PUT" ? route.abort( "internetdisconnected" ) : route.continue()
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

/**
 * An edit whose write has failed. Without the wait the flush on closing could still send it, past the route,
 * and the next visit would find it saved with nothing to restore.
 */
async function renameUnsent( page: Page, name: string ) {
	await rename( page, name );
	await expect( pill( page ) ).toHaveText( "Could not save. Trying again." );
}

async function selectView( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await settings.getByRole( "menuitemradio", { name, exact: true } ).click();
	await closeSettings( page );
}

async function setAutosave( page: Page, on: boolean ) {
	const settings = await openSettings( page );
	await settings.getByRole( "checkbox", { name: "Autosave view changes", exact: true } ).setChecked( on );
	await closeSettings( page );
}

async function setRows( page: Page, rows: number ) {
	const card    = demo( page );
	await card.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const editor  = card.getByRole( "dialog", { name: "Edit table", exact: true } );
	const summary = editor.locator( "summary" ).filter( { hasText: "Table settings" } );
	if ( ( await summary.locator( ".." ).getAttribute( "data-open" ) ) !== "true" ) {
		await summary.click();
	}
	const field   = editor.getByLabel( "Visible rows", { exact: true } );
	await field.fill( String( rows ) );
	await field.press( "Tab" );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( editor ).toBeHidden();
}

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

/** Whether leaving now would be asked about, without leaving. */
function asksFirst( page: Page ) {
	return page.evaluate( () => !window.dispatchEvent( new Event( "beforeunload", { cancelable: true } ) ) );
}

/** A first saved view, so later edits have a saved version under them. */
async function saveAlpha( page: Page ) {
	await rename( page, "Alpha" );
	await expect.poll( names ).toContain( "Alpha" );
	await expect( pill( page ) ).toHaveText( "Saved" );
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "saves after a pause, and every ten seconds while the edits go on", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	const sent              = writes( page );
	await stopClock( page );
	const settings          = await openSettings( page );
	await expect( saveView( page ) ).toHaveCount( 0 );
	const name              = settings.getByRole( "textbox", { name: "View name", exact: true } );
	for ( let second = 1; second <= 12; second++ ) {
		await name.fill( `Typing ${ second }` );
		await page.clock.runFor( 1000 );
	}
	// Edits at 0 to 11 seconds: one write at 10, with what had been typed by then.
	await expect.poll( () => sent.map( ( config ) => config.views[ 0 ].name ) ).toEqual( [ "Typing 10" ] );
	await pass( page, async () => ( await names() )[ 0 ], "Typing 12" );
	await expect.poll( () => sent.length ).toBe( 2 );
	// Sent as typed, so a pause in the middle of a name does not move what comes next.
	await name.fill( "Two " );
	await pass( page, async () => ( await names() )[ 0 ], "Two " );
	await expect( name ).toHaveValue( "Two " );
	await closeSettings( page );
	await expect( pill( page ) ).toHaveText( "Saved" );
	await expect( spoken( page ) ).toHaveText( "" );
	await page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 3 );
	await context.close();
} );

test( "two edited views arrive, the one left during its own save too", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	const settings          = await openSettings( page );
	await settings.getByRole( "button", { name: "Duplicate view", exact: true } ).click();
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Beta" );
	await closeSettings( page );
	await expect.poll( names ).toContain( "Beta" );

	let release    = () => {};
	let started    = () => {};
	const released = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	const sending  = new Promise<void>( ( resolve ) => {
		started = resolve;
	} );
	await page.route( "**/api/views", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			started();
			await released;
		}
		await route.continue();
	} );
	const before   = await names();
	await selectView( page, "Alpha" );
	await rename( page, "Alpha 2" );
	await sending;
	await expect( pill( page ) ).toHaveText( "Saving…" );
	await selectView( page, "Beta" );
	await rename( page, "Beta 2" );
	expect( await names() ).toEqual( before );
	release();
	await expect
		.poll( async () => ( await names() ).filter( ( name ) => name.endsWith( "2" ) ).sort() )
		.toEqual( [ "Alpha 2", "Beta 2" ] );
	await expect( pill( page ) ).toHaveText( "Saved" );
	await context.close();
} );

test( "keeps an edit made offline and saves it on reconnecting", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	await saveAlpha( page );
	const sent              = writes( page );
	await stopClock( page );
	await context.setOffline( true );
	await rename( page, "Made offline" );
	const offline           = "Offline. Kept on this device, saves when you are back online.";
	await expect( pill( page ) ).toHaveText( offline );
	await expect( spoken( page ) ).toHaveText( offline );
	// The notice under the picker must not offer drafts there is no button for.
	await expect( page.getByText( "Offline. Showing the last saved views.", { exact: true } ) ).toBeVisible();
	await page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 0 );
	expect( await asksFirst( page ) ).toBe( false );
	await context.setOffline( false );
	await pass( page, async () => ( await names() )[ 0 ], "Made offline" );
	await expect( pill( page ) ).toHaveText( "Saved" );
	await context.close();
} );

test( "tries again, further apart, while the server cannot write", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	await saveAlpha( page );
	let broken              = true;
	await page.route( "**/api/views", ( route ) =>
		broken && route.request().method() === "PUT"
			? route.fulfill( { status: 500, json: { error: "Cannot write." } } )
			: route.continue()
	);
	const sent              = writes( page );
	await stopClock( page );
	await rename( page, "Second try" );
	await page.clock.runFor( 1500 );
	await expect( pill( page ) ).toHaveText( "Could not save. Trying again." );
	await expect( spoken( page ) ).toHaveText( "Could not save. Trying again." );
	await pass( page, async () => sent.length, 2 );
	broken                  = false;
	await pass( page, async () => ( await names() )[ 0 ], "Second try" );
	await expect( pill( page ) ).toHaveText( "Saved" );
	await expect( spoken( page ) ).toHaveText( "" );
	await context.close();
} );

test( "stops when the role is taken away, and never publishes what a viewer changed", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	await saveAlpha( page );
	let viewer              = false;
	await page.route( "**/api/session", async ( route ) => {
		if ( !viewer ) {
			return route.continue();
		}
		const response = await route.fetch();
		const body     = await response.json();
		await route.fulfill( { json: { ...body, user: { ...body.user, role: "viewer" } } } );
	} );
	await page.route( "**/api/views", ( route ) =>
		viewer && route.request().method() === "PUT"
			? route.fulfill( { status: 403, json: { error: "Not allowed." } } )
			: route.continue()
	);
	const sent              = writes( page );
	await stopClock( page );
	viewer                  = true;
	await rename( page, "Sent as editor" );
	await page.clock.runFor( 1500 );
	const reason            = "Viewers cannot save views or review changes to the workspace.";
	await expect( page.locator( "header" ).getByRole( "status" ) ).toHaveText( reason );
	await rename( page, "Changed as viewer" );
	await page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 1 );

	viewer = false;
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await expect( pill( page ) ).toBeVisible();
	await page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 1 );
	expect( await names() ).toContain( "Alpha" );
	// An edit made as an editor again is the editor's, and goes.
	await rename( page, "Changed as editor" );
	await pass( page, async () => ( await names() )[ 0 ], "Changed as editor" );
	await context.close();
} );

test( "off keeps edits as unsaved changes with Save view, and on sends them", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	await saveAlpha( page );
	const sent              = writes( page );
	await stopClock( page );
	// Switched off while an edit is waiting: its timer goes with it.
	await rename( page, "Waiting" );
	await setAutosave( page, false );
	await page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 0 );
	await expect( page.locator( "header" ).getByRole( "status" ) ).toHaveText( "Unsaved changes" );
	await expect( saveView( page ) ).toBeVisible();
	expect( await asksFirst( page ) ).toBe( true );

	await page.reload();
	await expect( saveView( page ) ).toBeVisible();
	await expect( leftList( page ) ).toContainText( "Waiting" );
	await setAutosave( page, true );
	await expect( saveView( page ) ).toHaveCount( 0 );
	await pass( page, async () => ( await names() )[ 0 ], "Waiting" );
	await expect( leftList( page ) ).toHaveCount( 0 );
	await context.close();
} );

test( "saves by itself what a page closed with autosave off left, once it is on", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await setAutosave( page, false );
	await rename( page, "Left with autosave off" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Left with autosave off" ] );
	await page.close();
	expect( await names() ).toEqual( expect.arrayContaining( [ "Alpha" ] ) );

	const settingsPage = await context.newPage();
	await settingsPage.goto( "/api/health" );
	await settingsPage.evaluate( ( key ) => localStorage.setItem( key, "on" ), PREFERENCE );
	await settingsPage.close();
	const next         = await visit( context );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Left with autosave off" );
	await expect.poll( () => keptNames( next ) ).toEqual( [] );
	await expect( leftList( next ) ).toHaveCount( 0 );
	await context.close();
} );

test( "saves by itself what a page closed before it could send left", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await dropWrites( page );
	await renameUnsent( page, "Closed too soon" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Closed too soon" ] );
	await page.close();
	expect( ( await names() )[ 0 ] ).toBe( "Alpha" );
	const next              = await visit( context );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Closed too soon" );
	await expect.poll( () => keptNames( next ) ).toEqual( [] );
	await expect( leftList( next ) ).toHaveCount( 0 );
	await context.close();
} );

test( "applies nothing by itself without Web Locks", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await dropWrites( page );
	await renameUnsent( page, "Maybe still open" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Maybe still open" ] );
	await page.close();
	await context.addInitScript( () => {
		Object.defineProperty( navigator, "locks", { configurable: true, value: undefined } );
	} );
	const next              = await context.newPage();
	const sent              = writes( next );
	await next.goto( "/" );
	await expect(
		leftList( next ).getByRole( "heading", { name: "Maybe still open", exact: true } )
	).toBeVisible();
	expect( sent ).toHaveLength( 0 );
	await context.close();
} );

test( "of two closed pages' copies of a view, saves the newest and lists the other", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	const second            = await visit( context );
	const observer          = await context.newPage();
	await observer.goto( "/api/health" );
	// Keep the context offline through closure, including any last save sent with keepalive.
	await context.setOffline( true );
	await rename( page, "Older" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Older" ] );
	await rename( second, "Newer" );
	await expect.poll( () => keptNames( second ) ).toEqual( [ "Newer", "Older" ] );

	// Closing a page and releasing its browser lock are separate events.
	await page.close();
	await second.close();
	await expect
		.poll( () =>
			observer.evaluate( async () => {
				const { held } = await navigator.locks.query();
				return held?.filter( ( { name } ) => name?.startsWith( "general-data-dashboard.view-writer." ) )
					.length;
			} )
		)
		.toBe( 0 );
	await observer.close();
	await expect.poll( names ).toEqual( [ "Alpha" ] );
	await context.setOffline( false );
	const next = await visit( context );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Newer" );
	await expect( leftList( next ).getByRole( "heading", { name: "Older", exact: true } ) ).toBeVisible();
	await expect( leftList( next ).getByRole( "listitem" ) ).toHaveCount( 1 );
	await expect.poll( () => keptNames( next ) ).toEqual( [ "Older" ] );
	await context.close();
} );

test( "lists, and leaves alone, a copy that cannot go back in place", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await dropWrites( page );
	await renameUnsent( page, "Mine" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Mine" ] );
	await page.close();
	const other             = await open( browser );
	await rename( other.page, "Theirs" );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Theirs" );

	const next = await context.newPage();
	const sent = writes( next );
	await next.goto( "/" );
	await expect( leftList( next ).getByRole( "heading", { name: "Mine", exact: true } ) ).toBeVisible();
	expect( sent ).toHaveLength( 0 );
	expect( ( await names() )[ 0 ] ).toBe( "Theirs" );
	await context.close();
	await other.context.close();
} );

test( "pauses a view another device changed, and sends it no more", async ( { browser } ) => {
	const a = await open( browser, { clock: true } );
	await saveAlpha( a.page );
	const b = await open( browser );
	await rename( b.page, "From B" );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "From B" );

	const sent = writes( a.page );
	await stopClock( a.page );
	await rename( a.page, "From A" );
	await a.page.clock.runFor( 1500 );
	const why  = "Not saved. This view changed on another device or tab.";
	await expect( pill( a.page ) ).toHaveText( why );
	await expect( spoken( a.page ) ).toHaveText( why );
	await rename( a.page, "From A again" );
	await a.page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 1 );
	expect( ( await names() )[ 0 ] ).toBe( "From B" );
	expect( await asksFirst( a.page ) ).toBe( true );
	await a.page
		.getByRole( "region", { name: "Not saved", exact: true } )
		.getByRole( "button", { name: "Use the newer one", exact: true } )
		.click();
	await a.page
		.getByRole( "dialog", { name: "Use the newer one?", exact: true } )
		.getByRole( "button", { name: "Use the newer one", exact: true } )
		.click();
	await expect( pill( a.page ) ).not.toHaveText( why );
	expect( await asksFirst( a.page ) ).toBe( false );
	await a.context.close();
	await b.context.close();
} );

test( "asks before leaving only when this browser holds no copy of the edit", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await dropWrites( page );
	await rename( page, "Kept here" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Kept here" ] );
	await expect.poll( () => asksFirst( page ) ).toBe( false );
	await rename( page, "" );
	await expect.poll( () => asksFirst( page ) ).toBe( true );
	await expect( pill( page ) ).toHaveText( "Enter a name for this view." );
	await page.evaluate( ( prefix ) => {
		const store               = Storage.prototype.setItem;
		Storage.prototype.setItem = function ( key: string, value: string ) {
			if ( key.startsWith( prefix ) ) {
				throw new DOMException( "Full", "QuotaExceededError" );
			}
			store.call( this, key, value );
		};
	}, COPY_PREFIX );
	await rename( page, "Not kept" );
	await expect( page.getByRole( "alert" ).filter( { hasText: "could not keep a copy" } ) ).toContainText(
		"Keep this page open until they are saved."
	);
	expect( await asksFirst( page ) ).toBe( true );
	await context.close();
} );

test( "sends at once when the page is hidden, and not a second time", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	await saveAlpha( page );
	const sent              = writes( page );
	await stopClock( page );
	await rename( page, "Put away" );
	await page.evaluate( () => {
		Object.defineProperty( document, "visibilityState", { configurable: true, value: "hidden" } );
		document.dispatchEvent( new Event( "visibilitychange" ) );
		window.dispatchEvent( new Event( "pagehide" ) );
	} );
	// The clock has not moved, so only the flush can have sent it.
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Put away" );
	await expect( pill( page ) ).toHaveText( "Saved" );
	await page.clock.runFor( 60_000 );
	expect( sent ).toHaveLength( 1 );
	await context.close();
} );

test( "asks on sign-out only while an edit has not reached the server", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await dropWrites( page );
	await rename( page, "Not sent" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Not sent" ] );
	const signOut           = page.getByRole( "button", { name: "Sign out", exact: true } );
	const question          = page.getByRole( "dialog", { name: "Sign out?", exact: true } );
	await signOut.click();
	await question.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await dialogsClosed( page );
	await page.unroute( "**/api/views" );
	await rename( page, "Sent" );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Sent" );
	await expect.poll( () => keptNames( page ) ).toEqual( [] );
	await signOut.click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await context.close();
} );

test( "takes back one batch of layout changes at a time, and no data edit", async ( { browser } ) => {
	const { context, page } = await open( browser, { clock: true } );
	await saveAlpha( page );
	// A column to type data into, added before the reload so it is not one of the changes to take back.
	await demo( page ).getByRole( "button", { name: "Add field", exact: true } ).click();
	const adding            = page.getByRole( "dialog" );
	await adding.getByLabel( "Field name", { exact: true } ).fill( "Checked by" );
	await adding.getByRole( "button", { name: "Add field", exact: true } ).click();
	await dialogsClosed( page );
	await expect( pill( page ) ).toHaveText( "Saved" );
	await page.reload();
	await expect( demo( page ).getByRole( "button", { name: "Edit table", exact: true } ) ).toBeEnabled();
	await stopClock( page );
	await expect( undo( page ) ).toHaveAttribute( "aria-disabled", "true" );
	await setRows( page, 6 );
	await page.clock.runFor( 2000 );
	await setRows( page, 7 );
	await pass( page, savedRows, 7 );
	await undo( page ).click();
	await pass( page, savedRows, 6 );
	await undo( page ).click();
	await pass( page, savedRows, 10 );
	await expect( undo( page ) ).toHaveAttribute( "aria-disabled", "true" );
	await expect( undo( page ) ).toBeFocused();

	const sent = writes( page );
	const note = demo( page )
		.getByRole( "textbox", { name: /^Checked by for / } )
		.first();
	await note.fill( "Checked in person" );
	await note.press( "Tab" );
	const data = demo( page ).getByRole( "button", { name: "Undo last data edit", exact: true } );
	await expect( data ).toBeEnabled();
	await expect( undo( page ) ).toHaveAttribute( "aria-disabled", "true" );
	await data.click();
	await expect( note ).toHaveValue( "" );
	await page.clock.runFor( 30_000 );
	expect( sent ).toHaveLength( 0 );
	await context.close();
} );

test( "discards back to the version this page opened with", async ( { browser } ) => {
	const { context, page } = await open( browser );
	await saveAlpha( page );
	await page.reload();
	await rename( page, "Tried out" );
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Tried out" );
	const settings          = await openSettings( page );
	const discard           = settings.getByRole( "button", { name: "Discard changes", exact: true } );
	await discard.click();
	await expect( settings ).toContainText( "as it was when you opened this page?" );
	await discard.click();
	await expect.poll( async () => ( await names() )[ 0 ] ).toBe( "Alpha" );
	await expect( discard ).toBeDisabled();
	await context.close();
} );

test( "writes nothing while opening, or for fields that are only cleaned up", async ( { browser } ) => {
	const empty          = await open( browser, { clock: true } );
	const first          = writes( empty.page );
	await empty.page.clock.fastForward( 60_000 );
	expect( first ).toHaveLength( 0 );
	await saveAlpha( empty.page );
	await empty.context.close();
	// A saved review column whose field no longer exists is dropped from what is shown, not from what is saved.
	const file           = JSON.parse( await readFile( viewsFile, "utf8" ) ) as SavedViews;
	const table          = file.views[ 0 ].items.find( ( item ) => item.datasetId === "demo-field-notes" )!;
	table.reviewFieldIds = [ ...( table.reviewFieldIds ?? [] ), "review-gone" ];
	await writeFile( viewsFile, JSON.stringify( file ) );

	const next = await open( browser, { clock: true } );
	const sent = writes( next.page );
	await next.page.clock.fastForward( 60_000 );
	await next.page.clock.fastForward( 60_000 );
	expect( sent ).toHaveLength( 0 );
	await next.context.close();
} );

for ( const viewport of [ phoneViewport, { width: 320, height: 740 } ] ) {
	test( `the header fits a ${ viewport.width }px screen`, async ( { browser } ) => {
		const { context, page } = await open( browser, { viewport } );
		const box               = ( await undo( page ).boundingBox() )!;
		expect( box.height ).toBeGreaterThanOrEqual( 44 );
		expect( box.x + box.width ).toBeLessThanOrEqual( viewport.width );
		expect( await page.evaluate( () => document.documentElement.scrollWidth ) ).toBeLessThanOrEqual(
			viewport.width
		);
		await context.close();
	} );
}
