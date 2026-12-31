import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { restoreAccounts, type TestRole } from "../support/accounts";
import { stockSnapshot } from "../support/importedSnapshots";
import {
	datasetHeaders,
	resetServerData,
	serverOrigin as origin,
	serverViewsDir,
	signInAs,
} from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

// Several accounts taking turns in one browser. An import belongs to the account that made it. One made
// without an account belongs to the browser: everyone there sees it, and nobody's sign-in uploads it.

const MARKER   = "Private-batteries";
const FILE     = {
	name: "inventory.json",
	mimeType: "application/json",
	buffer: Buffer.from(
		JSON.stringify( [
			{ code: "001", item: MARKER, stock: 3 },
			{ code: "002", item: "Tape", stock: 7 },
		] )
	),
};
const DATABASE = "general-data-dashboard.import-snapshots";

type StoredImport = { datasetId: unknown; scope?: string; workspaceRevision?: string };

async function open( context: BrowserContext ) {
	const page = await context.newPage();
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
	return page;
}

async function openAs( context: BrowserContext, role: TestRole ) {
	await signInAs( context.request, role );
	return open( context );
}

function marker( page: Page ) {
	return page.getByTitle( MARKER, { exact: true } );
}

async function addTableDialog( page: Page ) {
	await addFromMenu( page, "Table" );
	return page.getByRole( "dialog", { name: "Add table", exact: true } );
}

async function importFile( page: Page, description: string ) {
	const dialog = await addTableDialog( page );
	await expect( dialog ).toContainText( description );
	await dialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( FILE );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	await expect( marker( page ) ).toBeVisible();
}

async function saveView( page: Page ) {
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect( page.getByText( /^Saved\. Other devices get it/ ) ).toBeVisible();
}

/** Signs out through the question, which must contain `text`. */
async function signOut( page: Page, text: string ) {
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Sign out?" } );
	await expect( dialog ).toContainText( text );
	await expect( dialog ).not.toContainText( "discard" );
	await dialog.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await page.close();
}

/** The browser's stored imports as they are. Tries again when a change of account reloads the page meanwhile. */
async function storedImports( page: Page ) {
	let found: StoredImport[] = [];
	await expect( async () => {
		found = await _readImports( page );
	} ).toPass();
	return found;
}

function _readImports( page: Page ) {
	return page.evaluate(
		( name ) =>
			new Promise<StoredImport[]>( ( resolve, reject ) => {
				const request     = indexedDB.open( name, 1 );
				request.onerror   = () => reject( request.error );
				request.onsuccess = () => {
					const all     = request.result.transaction( "snapshots" ).objectStore( "snapshots" ).getAll();
					all.onsuccess = () => {
						request.result.close();
						resolve( all.result );
					};
					all.onerror   = () => reject( all.error );
				};
			} ),
		DATABASE
	);
}

async function sharedDatasets( page: Page ) {
	return (
		await (
			await page.request.get( `${ origin }/api/datasets`, { headers: await datasetHeaders( page.request ) } )
		).json()
	).datasets;
}

async function savedViewCount( page: Page ) {
	return ( await ( await page.request.get( `${ origin }/api/views` ) ).json() ).config.views.length;
}

test.beforeEach( async () => {
	await resetServerData();
} );

test.afterEach( async () => {
	await restoreAccounts( serverViewsDir );
} );

test( "an import opens only for its account, and saving the view elsewhere keeps its table", async ( {
	browser,
} ) => {
	const shared = await browser.newContext( { baseURL: origin } );
	const editor = await openAs( shared, "editor" );
	await importFile( editor, "opens only with your account" );
	await saveView( editor );
	const before = await storedImports( editor );
	expect( before ).toHaveLength( 1 );
	await signOut( editor, "1 file you imported stays in this browser, hidden from other accounts" );

	// Another device has the view, hidden, and none of the rows.
	const other = await browser.newContext( { baseURL: origin } );
	const away  = await openAs( other, "editor" );
	await expect( away.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
	expect( await storedImports( away ) ).toEqual( [] );
	for ( const path of [ "views", "review", "source-fields" ] ) {
		expect( await ( await away.request.get( `${ origin }/api/${ path }` ) ).text() ).not.toContain( MARKER );
	}

	// So has the next account in the same browser, although the rows are still stored there.
	for ( const role of [ "viewer", "owner" ] as const ) {
		const next = await openAs( shared, role );
		await expect( next.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
		await expect( marker( next ) ).toHaveCount( 0 );
		expect( await sharedDatasets( next ) ).toEqual( [] );
		expect( await storedImports( next ) ).toEqual( before );
		if ( role === "owner" ) {
			// The page shows a stand-in for the hidden view. Saving it adds a view of its own.
			await saveView( next );
			await next.reload();
			await expect( next.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
			expect( await savedViewCount( next ) ).toBe( 2 );
		}
		await next.getByRole( "button", { name: "Sign out", exact: true } ).click();
		await expect( next.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
		await next.close();
	}

	const back = await openAs( shared, "editor" );
	await expect( back.getByText( /this device does not have/ ) ).toHaveCount( 0 );
	expect( await storedImports( back ) ).toEqual( before );
	await back
		.getByRole( "navigation", { name: "Saved views" } )
		.getByRole( "button", { name: /^Overview \d+ tables$/, expanded: false } )
		.and( back.locator( "button[aria-controls]" ) )
		.click();
	await back
		.getByRole( "dialog", { name: "Choose a view" } )
		.getByRole( "button", { name: "Overview 4 tables", exact: true } )
		.click();
	await expect( marker( back ) ).toBeVisible();
	await shared.close();
	await other.close();
} );

test( "a new view saves while the only saved view is hidden, and leaves nothing unsaved", async ( {
	browser,
} ) => {
	const first  = await browser.newContext( { baseURL: origin } );
	const editor = await openAs( first, "editor" );
	await importFile( editor, "opens only with your account" );
	await saveView( editor );
	await first.close();

	const second     = await browser.newContext( { baseURL: origin } );
	const owner      = await openAs( second, "owner" );
	await expect( owner.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
	await owner.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings   = owner.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await settings.getByRole( "button", { name: "New view", exact: true } ).click();
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Owner's view" );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await saveView( owner );
	const { config } = await ( await owner.request.get( `${ origin }/api/views` ) ).json();
	// The new view goes after the hidden one, which keeps its place in the saved list.
	expect( config.views.map( ( view: { name: string } ) => view.name ) ).toEqual( [ "Overview", "Owner's view" ] );
	await owner.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( owner.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await second.close();
} );

test( "an account's import reopens offline, and after its session ended", async ( { browser } ) => {
	const context = await browser.newContext( { baseURL: origin } );
	const page    = await openAs( context, "editor" );
	await importFile( page, "opens only with your account" );
	await saveView( page );
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
	} );
	await page.reload();
	await expect( marker( page ) ).toBeVisible();

	await context.setOffline( true );
	await page.close();
	const cold = await context.newPage();
	await cold.goto( "/" );
	await expect( marker( cold ) ).toBeVisible();

	await context.setOffline( false );
	await context.clearCookies();
	await cold.reload();
	await expect( cold.getByText( /^Signed out\. Showing the views this browser saw last/ ) ).toBeVisible();
	await expect( marker( cold ) ).toBeVisible();
	await context.close();
} );

test( "a new account with an old username does not get the old account's imports", async ( { browser } ) => {
	const owner   = await browser.newContext( { baseURL: origin } );
	await signInAs( owner.request, "owner" );
	const account = { username: "editor2", password: "password5678", role: "editor" };
	const created = await ( await owner.request.post( "/api/accounts", { data: account } ) ).json();

	const shared = await browser.newContext( { baseURL: origin } );
	const signIn = async () => {
		const response = await shared.request.post( "/api/session", { data: account } );
		expect( response.status() ).toBe( 200 );
		return open( shared );
	};
	const first  = await signIn();
	await importFile( first, "opens only with your account" );
	await saveView( first );
	const before = await storedImports( first );
	await signOut( first, "1 file you imported stays in this browser" );

	const createdAt = encodeURIComponent( created.account.createdAt );
	const removed   = await owner.request.delete( `/api/accounts/editor2?createdAt=${ createdAt }` );
	expect( removed.status() ).toBe( 200 );
	expect( ( await owner.request.post( "/api/accounts", { data: account } ) ).status() ).toBe( 201 );
	const second    = await signIn();
	await expect( second.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
	await expect( marker( second ) ).toHaveCount( 0 );
	expect( await storedImports( second ) ).toEqual( before );
	await shared.close();
	await owner.close();
} );

test( "an import older than accounts stays the browser's: every account sees it and none uploads it", async ( {
	browser,
} ) => {
	const context  = await browser.newContext( { baseURL: origin } );
	const snapshot = stockSnapshot( `before-accounts-${ Date.now() }`, 3 );
	const seed     = await context.newPage();
	await seed.goto( "/login" );
	await seed.evaluate(
		( { name, value } ) =>
			new Promise<void>( ( resolve, reject ) => {
				const request           = indexedDB.open( name, 1 );
				request.onupgradeneeded = () =>
					request.result.createObjectStore( "snapshots", { keyPath: "datasetId" } );
				request.onerror         = () => reject( request.error );
				request.onsuccess       = () => {
					const transaction      = request.result.transaction( "snapshots", "readwrite" );
					transaction
						.objectStore( "snapshots" )
						.put( { datasetId: value.dataset.id, snapshot: value } );
					transaction.oncomplete = () => {
						request.result.close();
						resolve();
					};
					transaction.onerror    = () => reject( transaction.error );
				};
			} ),
		{ name: DATABASE, value: snapshot }
	);
	await seed.close();
	const legacy   = [ { datasetId: snapshot.dataset.id, snapshot } ];

	const uploads: string[] = [];
	context.on( "request", ( request ) => {
		if ( request.method() === "PUT" && request.url().includes( "/api/datasets/" ) ) {
			uploads.push( request.url() );
		}
	} );
	for ( const role of [ "editor", "owner" ] as const ) {
		const synced = context.waitForEvent( "response", ( response ) =>
			response.url().endsWith( "/api/datasets" )
		);
		const page   = await openAs( context, role );
		await synced;
		const dialog = await addTableDialog( page );
		await dialog.getByRole( "button", { name: /^Dataset:/ } ).click();
		await expect( page.getByRole( "menuitemradio", { name: "Stock", exact: true } ) ).toBeVisible();
		await page.keyboard.press( "Escape" );
		await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await signOut( page, "1 imported file belongs to this browser, not to an account" );
	}
	const after             = await openAs( context, "viewer" );
	expect( await storedImports( after ) ).toEqual( legacy );
	expect( uploads ).toEqual( [] );
	await context.close();
} );

test( "an owner's import that never reached the server waits for the owner and uploads then", async ( {
	browser,
} ) => {
	// A service worker taking over mid-test can send requests past page.route.
	const context = await browser.newContext( { baseURL: origin, serviceWorkers: "block" } );
	const page    = await openAs( context, "owner" );
	const failed  = page.waitForEvent(
		"requestfailed",
		( request ) => request.method() === "PUT" && request.url().includes( "/api/datasets/" )
	);
	await page.route( "**/api/datasets/*", ( route ) => route.abort() );
	await importFile( page, "is saved to the workspace" );
	await failed;
	await saveView( page );
	await signOut( page, "1 file you imported stays in this browser" );

	const viewer   = await openAs( context, "viewer" );
	await expect( viewer.getByText( /1 saved view uses data this device does not have/ ) ).toBeVisible();
	const [ kept ] = await storedImports( viewer );
	expect( kept.workspaceRevision ).toBeUndefined();
	expect( kept.scope ).toMatch( /^local:[0-9a-f]{16}$/ );
	await viewer.close();

	const back = await openAs( context, "owner" );
	await expect.poll( async () => ( await sharedDatasets( back ) ).length ).toBe( 1 );
	await expect.poll( async () => ( await storedImports( back ) )[ 0 ].workspaceRevision ).toMatch( /^[0-9a-f]{16}$/ );
	expect( await storedImports( back ) ).toHaveLength( 1 );
	await expect( marker( back ) ).toBeVisible();
	await context.close();
} );

test( "without imported files or edits, signing out asks nothing", async ( { browser } ) => {
	const context = await browser.newContext( { baseURL: origin } );
	const page    = await openAs( context, "viewer" );
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await context.close();
} );
