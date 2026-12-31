import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { testAccounts, type TestRole } from "../support/accounts";
import { resetServerData, serverOrigin as origin, serverViewsDir, signInAs } from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

const inventoryFile = {
	name: "inventory.json",
	mimeType: "application/json",
	buffer: Buffer.from( JSON.stringify( [ { code: "001", item: "Batteries", stock: 3 } ] ) ),
};

async function openPage( context: BrowserContext ) {
	const page = await context.newPage();
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	return page;
}

async function openAs( browser: Browser, role: TestRole, serviceWorkers: "allow" | "block" = "allow" ) {
	const context = await browser.newContext( { baseURL: origin, serviceWorkers } );
	await signInAs( context.request, role );
	const page    = await openPage( context );
	await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
	const scope   = ( await ( await context.request.get( `${ origin }/api/session` ) ).json() ).user.scope as string;
	return { context, page, scope };
}

async function createList( page: Page, name: string ) {
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByLabel( "Lookup name" ).fill( name );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	await expect( page.getByRole( "article" ).filter( { hasText: name } ) ).toBeVisible();
}

async function savedLists() {
	try {
		const review = JSON.parse( await readFile( path.join( serverViewsDir, "review.json" ), "utf8" ) );
		return review.lookups.map( ( lookup: { name: string } ) => lookup.name );
	} catch {
		return [];
	}
}

async function serverFiles() {
	const read = ( name: string ) => readFile( path.join( serverViewsDir, name ), "utf8" ).catch( () => null );
	return { views: await read( "views.json" ), review: await read( "review.json" ) };
}

type ImportEntry = { datasetId: string | [string, string]; workspaceRevision?: string; scope?: string };

/** What this browser keeps: localStorage keys, IndexedDB names and the import store's entries. */
async function browserStorage( page: Page ) {
	return page.evaluate( async () => {
		const imports = await new Promise<ImportEntry[]>( ( resolve, reject ) => {
			const open           = indexedDB.open( "general-data-dashboard.import-snapshots", 1 );
			open.onupgradeneeded = () => open.result.createObjectStore( "snapshots", { keyPath: "datasetId" } );
			open.onerror         = () => reject( open.error );
			open.onsuccess       = () => {
				const request     = open.result.transaction( "snapshots" ).objectStore( "snapshots" ).getAll();
				request.onerror   = () => reject( request.error );
				request.onsuccess = () => {
					open.result.close();
					resolve(
						( request.result as ImportEntry[] ).map( ( { datasetId, workspaceRevision, scope } ) => ( {
							datasetId,
							workspaceRevision,
							scope,
						} ) )
					);
				};
			};
		} );
		return {
			keys: Object.keys( localStorage ),
			databases: ( await indexedDB.databases() ).map( ( item ) => item.name ?? "" ),
			imports,
		};
	} );
}

// Sorted, because a browser lists its stored keys in no fixed order.
function scoped( names: string[], scope: string ) {
	return names.filter( ( name ) => name.endsWith( `@${ scope }` ) ).sort();
}

async function marker( page: Page ) {
	return page.evaluate( () => localStorage.getItem( "general-data-dashboard.workspace-scope.v1" ) );
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "sign-out removes this account's copy, keeps its imports and the device's settings, and changes no server data", async ( {
	browser,
} ) => {
	const { context, page, scope } = await openAs( browser, "editor" );
	await addFromMenu( page, "Table" );
	const dialog                   = page.getByRole( "dialog", { name: "Add table", exact: true } );
	await dialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( inventoryFile );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	await expect( page.getByRole( "region", { name: "inventory", exact: true } ) ).toBeVisible();
	// The new table is an unsaved view change until it is saved, and that alone would ask first.
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page
			.getByRole( "status" )
			.filter( { hasText: "Saved. Other devices get it the next time they open the dashboard." } )
	).toBeVisible();
	await createList( page, "Synced list" );
	await expect.poll( savedLists ).toEqual( [ "Synced list" ] );
	await page.evaluate( ( accountScope ) => {
		localStorage.setItem( "general-data-dashboard.live-record-hours.v1", "48" );
		// Stands in for live records saved while this account was signed in.
		const open           = indexedDB.open( `general-data-dashboard.live-records.v1@${ accountScope }`, 1 );
		open.onupgradeneeded = () => open.result.createObjectStore( "datasets", { keyPath: "datasetId" } );
		open.onsuccess       = () => open.result.close();
	}, scope );

	const before = await browserStorage( page );
	expect( scoped( before.keys, scope ) ).toContain( `general-data-dashboard.review.v1@${ scope }` );
	expect( scoped( before.databases, scope ) ).toContain( `general-data-dashboard.live-records.v1@${ scope }` );
	const server = await serverFiles();

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await page
		.getByRole( "dialog", { name: "Sign out?" } )
		.getByRole( "button", { name: "Sign out", exact: true } )
		.click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	const after = await browserStorage( page );
	expect( scoped( after.keys, scope ) ).toEqual( [] );
	expect( scoped( after.databases, scope ) ).toEqual( [] );
	expect( after.keys ).toContain( "general-data-dashboard.live-record-hours.v1" );
	expect( after.keys ).not.toContain( "general-data-dashboard.workspace-cleanup.v1" );
	expect( await marker( page ) ).toBe( "signed-out" );
	// The editor's import never reached the workspace. It stays, as the editor's.
	expect( after.imports ).toEqual( before.imports );
	expect( after.imports ).toHaveLength( 1 );
	expect( after.imports[ 0 ].scope ).toBe( `local:${ scope }` );
	expect( after.imports[ 0 ].workspaceRevision ).toBeUndefined();
	expect( await serverFiles() ).toEqual( server );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( page.getByRole( "article" ).filter( { hasText: "Synced list" } ) ).toHaveCount( 0 );
	await context.close();
} );

test( "unsynced edits ask first: Cancel keeps the session and the edits, discarding removes them", async ( {
	browser,
} ) => {
	// A service worker taking over mid-test can send requests past page.route.
	const { context, page, scope } = await openAs( browser, "editor", "block" );
	await page.route( "**/api/review", ( route ) =>
		route.request().method() === "PUT"
			? route.fulfill( { status: 503, body: "Unavailable" } )
			: route.continue()
	);
	await createList( page, "Unsynced list" );
	const pendingKey               = `general-data-dashboard.review-pending.v1@${ scope }`;
	await expect.poll( () => page.evaluate( ( key ) => localStorage.getItem( key ), pendingKey ) ).toBe( "1" );

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const confirm = page.getByRole( "dialog", { name: "Sign out?", exact: true } );
	await expect( confirm ).toContainText( "workspace edits the server does not have yet" );
	await confirm.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( confirm ).toBeHidden();
	await expect( page.getByText( "editor1 · Editor", { exact: true } ) ).toBeVisible();
	expect( ( await context.request.get( `${ origin }/api/views` ) ).status() ).toBe( 200 );
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), pendingKey ) ).toBe( "1" );
	await expect( page.getByRole( "article" ).filter( { hasText: "Unsynced list" } ) ).toBeVisible();

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await confirm
		.getByRole( "button", { name: "Sign out and discard local workspace edits", exact: true } )
		.click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	expect( scoped( ( await browserStorage( page ) ).keys, scope ) ).toEqual( [] );
	expect( await savedLists() ).toEqual( [] );
	await context.close();
} );

test( "a sign-out the server refuses removes nothing", async ( { browser } ) => {
	const { context, page, scope } = await openAs( browser, "editor" );
	await createList( page, "Kept list" );
	await expect.poll( savedLists ).toEqual( [ "Kept list" ] );
	const before                   = await browserStorage( page );
	await page.route( "**/api/session", ( route ) =>
		route.request().method() === "DELETE" ? route.fulfill( { status: 500, body: "{}" } ) : route.continue()
	);

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "alert" ).filter( { hasText: "Could not sign out. Try again." } ) ).toBeVisible();
	expect( scoped( ( await browserStorage( page ) ).keys, scope ) ).toEqual( scoped( before.keys, scope ) );
	expect( await marker( page ) ).toBe( `account:${ scope }` );
	expect( ( await context.request.get( `${ origin }/api/views` ) ).status() ).toBe( 200 );
	await expect( page.getByRole( "article" ).filter( { hasText: "Kept list" } ) ).toBeVisible();
	await context.close();
} );

test( "another open tab drops the account's data, and the next account never sees that copy", async ( {
	browser,
} ) => {
	const { context, page, scope } = await openAs( browser, "editor" );
	const other                    = await openPage( context );
	await createList( other, "Second tab list" );
	await expect.poll( savedLists ).toEqual( [ "Second tab list" ] );

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	// The other tab reloads into the signed-out copy, which never held the list.
	await expect( other.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await other.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( other.getByRole( "article" ).filter( { hasText: "Second tab list" } ) ).toHaveCount( 0 );
	expect( scoped( ( await browserStorage( other ) ).keys, scope ) ).toEqual( [] );

	// Another account with the server out of reach shows only its own (empty) copy.
	await signInAs( context.request, "owner" );
	// Every tab, or the first one would pull the shared list from the server into the owner's copy.
	await context.route( "**/api/review", ( route ) => route.abort() );
	await other.reload();
	await expect( other.getByText( "owner1 · Owner", { exact: true } ) ).toBeVisible();
	await other.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( other.getByRole( "article" ).filter( { hasText: "Second tab list" } ) ).toHaveCount( 0 );
	expect( await marker( other ) ).toMatch( /^account:[0-9a-f]{16}$/ );
	expect( await marker( other ) ).not.toBe( `account:${ scope }` );
	await context.close();
} );

test( "a cleanup that cannot finish keeps the workspace hidden until it is tried again", async ( {
	browser,
} ) => {
	test.setTimeout( 60_000 );
	const { context, page, scope } = await openAs( browser, "editor" );
	await createList( page, "Hidden list" );
	await expect.poll( savedLists ).toEqual( [ "Hidden list" ] );
	// A page that holds this account's database open and ignores requests to close it.
	const holder                   = await context.newPage();
	await holder.goto( "/login" );
	await holder.evaluate(
		( name ) =>
			new Promise<void>( ( resolve, reject ) => {
				const open           = indexedDB.open( name, 1 );
				open.onupgradeneeded = () => open.result.createObjectStore( "mappings" );
				open.onerror         = () => reject( open.error );
				open.onsuccess       = () => {
					( window as unknown as { held: IDBDatabase } ).held = open.result;
					resolve();
				};
			} ),
		`general-data-dashboard.source-fields.v1@${ scope }`
	);

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "heading", { name: "Signing out", exact: true } ) ).toBeVisible();
	await expect( page.getByRole( "button", { name: "Lookups", exact: true } ) ).toHaveCount( 0 );
	await expect( page.getByRole( "heading", { name: "Signed out", exact: true } ) ).toBeVisible( {
		timeout: 20_000,
	} );
	await expect( page.getByText( /could not all be removed from this browser/ ) ).toBeVisible();
	await expect( page.getByRole( "button", { name: "Lookups", exact: true } ) ).toHaveCount( 0 );
	expect( await marker( page ) ).toBe( "signed-out" );
	expect(
		await page.evaluate( () => localStorage.getItem( "general-data-dashboard.workspace-cleanup.v1" ) )
	).toBe( JSON.stringify( [ scope ] ) );

	await holder.close();
	await page.getByRole( "button", { name: "Try again", exact: true } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	const after = await browserStorage( page );
	expect( scoped( after.keys, scope ) ).toEqual( [] );
	expect( scoped( after.databases, scope ) ).toEqual( [] );
	expect( after.keys ).not.toContain( "general-data-dashboard.workspace-cleanup.v1" );
	await context.close();
} );

test( "a draft in an inactive view still prompts before sign-out", async ( { browser } ) => {
	const { context, page } = await openAs( browser, "editor" );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings          = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await settings.getByRole( "button", { name: "Duplicate view" } ).click();
	await settings.getByRole( "button", { name: /^Selected view:/ } ).click();
	await settings.getByRole( "menuitemradio", { name: "Overview", exact: true } ).click();
	await expect( settings.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( "Overview" );
	await page.keyboard.press( "Escape" );
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const confirm           = page.getByRole( "dialog", { name: "Sign out?", exact: true } );
	await confirm.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
	await context.close();
} );

test( "same-account login completes a previously interrupted cleanup before it opens", async ( { browser } ) => {
	const { context, page, scope } = await openAs( browser, "editor" );
	await context.request.delete( `${ origin }/api/session` );
	await page.goto( "/login" );
	await page.evaluate( ( id ) => {
		localStorage.setItem( "general-data-dashboard.workspace-scope.v1", "signed-out" );
		localStorage.setItem( "general-data-dashboard.workspace-cleanup.v1", JSON.stringify( [ id ] ) );
		localStorage.setItem( `general-data-dashboard.review-pending.v1@${ id }`, "1" );
	}, scope );
	await page.getByLabel( "Username" ).fill( testAccounts.editor.username );
	await page.getByLabel( "Password" ).fill( testAccounts.editor.password );
	await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
	await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
	expect( await marker( page ) ).toBe( `account:${ scope }` );
	const after                    = await browserStorage( page );
	expect( after.keys ).not.toContain( `general-data-dashboard.review-pending.v1@${ scope }` );
	expect( after.keys ).not.toContain( "general-data-dashboard.workspace-cleanup.v1" );
	await context.close();
} );

test( "an offline unmarked browser preserves legacy review data without opening it", async ( { browser } ) => {
	const context = await browser.newContext( { baseURL: origin } );
	const page    = await openPage( context );
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await createList( page, "Unknown ownership" );
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
		const raw = localStorage.getItem( "general-data-dashboard.review.v1@signed-out" );
		if ( !raw ) {
			throw new Error( "Missing synthetic review" );
		}
		localStorage.setItem( "general-data-dashboard.review.v1", raw );
		localStorage.removeItem( "general-data-dashboard.review.v1@signed-out" );
		localStorage.removeItem( "general-data-dashboard.workspace-scope.v1" );
	} );
	await context.setOffline( true );
	await page.close();
	const offline = await openPage( context );
	await offline.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( offline.getByLabel( "Lookup name" ) ).toBeEnabled();
	await expect( offline.getByText( "Unknown ownership" ) ).toHaveCount( 0 );
	expect( await offline.evaluate( () => localStorage.getItem( "general-data-dashboard.review.v1" ) ) ).toContain(
		"Unknown ownership"
	);
	await context.close();
} );

test( "a refused scope transition stops sync and Try again signs out both tabs", async ( { browser } ) => {
	const { context, page, scope } = await openAs( browser, "editor" );
	const other                    = await openPage( context );
	await other.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await createList( page, "Two tabs" );
	await expect.poll( savedLists ).toEqual( [ "Two tabs" ] );
	await expect( other.getByRole( "article" ).filter( { hasText: "Two tabs" } ) ).toBeVisible();
	await page.evaluate( () => {
		const set                 = Storage.prototype.setItem;
		Storage.prototype.setItem = function ( key, value ) {
			if ( key === "general-data-dashboard.workspace-scope.v1" && value === "signed-out" ) {
				Storage.prototype.setItem = set;
				throw new DOMException( "Simulated marker failure", "QuotaExceededError" );
			}
			set.call( this, key, value );
		};
	} );
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const retry                    = page.getByRole( "button", { name: "Try again", exact: true } );
	await expect( retry ).toBeVisible();
	const requests                 = await page.evaluate( async () => {
		const urls: string[] = [];
		const original       = window.fetch;
		window.fetch         = ( input, options ) => {
			urls.push( String( input ) );
			return original( input, options );
		};
		window.dispatchEvent( new Event( "online" ) );
		await new Promise( ( resolve ) => setTimeout( resolve, 100 ) );
		window.fetch         = original;
		return urls;
	} );
	expect( requests.filter( ( url ) => /\/api\/(datasets|review|source-fields)/.test( url ) ) ).toEqual( [] );
	await retry.click();
	for ( const tab of [ page, other ] ) {
		await expect( tab.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
		expect( await marker( tab ) ).toBe( "signed-out" );
	}
	expect( scoped( ( await browserStorage( page ) ).keys, scope ) ).toEqual( [] );
	await context.close();
} );

/** Starts a new message format and goes back to the view, so its draft is out of sight. */
async function leaveFormatDraft( page: Page ) {
	await page.getByRole( "button", { name: "Message formats", exact: true } ).click();
	const formats = page.getByRole( "region", { name: "Message formats", exact: true } );
	await formats.getByRole( "button", { name: "Add format", exact: true } ).click();
	await formats.getByLabel( "How the message is worded" ).fill( "Paid RM{amount}" );
	// The default view is pinned in the sidebar.
	await page.getByRole( "group", { name: "Pinned views", exact: true } ).getByRole( "button" ).first().click();
	await expect( formats ).toBeHidden();
}

/** Whether leaving now would be asked about, without leaving. */
function asksFirst( page: Page ) {
	return page.evaluate( () => !window.dispatchEvent( new Event( "beforeunload", { cancelable: true } ) ) );
}

/** Records the browser questions, which a confirmed sign-out must never raise. */
function browserQuestions( page: Page ) {
	const asked: string[] = [];
	page.on( "dialog", ( dialog ) => {
		asked.push( dialog.type() );
		void dialog.dismiss();
	} );
	return asked;
}

async function confirmDiscard( page: Page ) {
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await page
		.getByRole( "dialog", { name: "Sign out?", exact: true } )
		.getByRole( "button", { name: "Sign out and discard local workspace edits", exact: true } )
		.click();
}

test( "view edits and editor drafts ask once before sign-out, and the browser never asks again", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "editor" );
	const asked             = browserQuestions( page );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings          = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Not saved" );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await leaveFormatDraft( page );

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const confirm = page.getByRole( "dialog", { name: "Sign out?", exact: true } );
	await confirm.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( confirm ).toBeHidden();
	expect( await asksFirst( page ) ).toBe( true );

	await confirmDiscard( page );
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	expect( asked ).toEqual( [] );
	await context.close();
} );

test( "a draft alone asks before sign-out, and a refused sign-out keeps the warning about leaving", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "editor" );
	const asked             = browserQuestions( page );
	await leaveFormatDraft( page );
	await page.route( "**/api/session", ( route ) =>
		route.request().method() === "DELETE" ? route.fulfill( { status: 500, body: "{}" } ) : route.continue()
	);

	await confirmDiscard( page );
	await expect( page.getByRole( "alert" ).filter( { hasText: "Could not sign out. Try again." } ) ).toBeVisible();
	expect( await asksFirst( page ) ).toBe( true );

	await page.unroute( "**/api/session" );
	await confirmDiscard( page );
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	expect( asked ).toEqual( [] );
	await context.close();
} );

test( "a sign-out that keeps the copy reloads at once, and the browser does not ask", async ( { browser } ) => {
	const { context, page, scope } = await openAs( browser, "editor" );
	const asked                    = browserQuestions( page );
	await leaveFormatDraft( page );
	const pendingKey               = `general-data-dashboard.review-pending.v1@${ scope }`;
	await page.route( "**/api/session", async ( route ) => {
		if ( route.request().method() === "DELETE" ) {
			// An edit nobody confirmed appears while the server ends the session, so the copy is kept.
			await page.evaluate( ( key ) => localStorage.setItem( key, "1" ), pendingKey );
		}
		await route.continue();
	} );

	await confirmDiscard( page );
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	expect( asked ).toEqual( [] );
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), pendingKey ) ).toBe( "1" );
	await context.close();
} );

const COPY_PREFIX = "general-data-dashboard.view-working-copy.v1.";

/** The unsaved view edits this browser keeps, for any account. */
function keptCopies( page: Page ) {
	return page.evaluate(
		( prefix ) =>
			Object.keys( localStorage )
				.filter( ( key ) => key.startsWith( prefix ) )
				.map( ( key ) => ( { key, name: JSON.parse( localStorage.getItem( key )! ).view.name as string } ) ),
		COPY_PREFIX
	);
}

async function keptNames( page: Page ) {
	return ( await keptCopies( page ) ).map( ( copy ) => copy.name ).sort();
}

async function editViewName( page: Page, name: string ) {
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( page.locator( "dialog[data-modal]" ) ).toHaveCount( 0 );
}

const leftPanel = ( page: Page ) => page.getByRole( "region", { name: "Changes you did not save", exact: true } );

test( "a view edit a closed page left asks before sign-out, and leaves with the account", async ( {
	browser,
} ) => {
	const { context, page: closed, scope } = await openAs( browser, "editor" );
	await editViewName( closed, "Left behind" );
	await expect.poll( () => keptNames( closed ) ).toEqual( [ "Left behind" ] );
	await closed.close();
	const page                             = await openPage( context );
	await expect( leftPanel( page ) ).toBeVisible();

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const confirm = page.getByRole( "dialog", { name: "Sign out?", exact: true } );
	await expect( confirm ).toContainText( "workspace edits the server does not have yet" );
	await confirm.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( page.locator( "dialog[data-modal]" ) ).toHaveCount( 0 );
	expect( await keptNames( page ) ).toEqual( [ "Left behind" ] );

	await confirmDiscard( page );
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	expect( scoped( ( await browserStorage( page ) ).keys, scope ) ).toEqual( [] );
	await context.close();
} );

test( "a view edit another tab keeps after the confirmation asks again", async ( { browser } ) => {
	const { context, page: first } = await openAs( browser, "editor" );
	const second                   = await openPage( context );
	await editViewName( second, "Edit one" );
	await expect.poll( () => keptNames( first ) ).toEqual( [ "Edit one" ] );

	await first.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const confirm = first.getByRole( "dialog", { name: "Sign out?", exact: true } );
	await expect( confirm ).toBeVisible();
	await editViewName( second, "Edit two" );
	await expect.poll( () => keptNames( first ) ).toEqual( [ "Edit two" ] );
	await confirm
		.getByRole( "button", { name: "Sign out and discard local workspace edits", exact: true } )
		.click();

	await expect( confirm ).toContainText( "New workspace edits were saved after you chose to sign out" );
	await confirm.getByRole( "button", { name: "Cancel", exact: true } ).click();
	expect( await keptNames( first ) ).toEqual( [ "Edit two" ] );
	await context.close();
} );

test( "an interrupted sign-out cleanup still spares a view edit nobody approved", async ( { browser } ) => {
	const { context, page } = await openAs( browser, "editor" );
	await editViewName( page, "Approved discard" );
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Approved discard" ] );
	const [ approved ]      = await keptCopies( page );
	await page.evaluate( ( key ) => {
		const remove                 = Storage.prototype.removeItem;
		Storage.prototype.removeItem = function ( name ) {
			if ( name === key ) {
				throw new DOMException( "Interrupted cleanup", "InvalidStateError" );
			}
			remove.call( this, name );
		};
	}, approved.key );
	await confirmDiscard( page );
	await expect( page.getByRole( "heading", { name: "Signed out" } ) ).toBeVisible();

	// Another writer's edit, as a tab from before the sign-out would have stored it late.
	await page.evaluate( ( key ) => {
		const saved = JSON.parse( localStorage.getItem( key )! );
		localStorage.setItem(
			key.replace( /\.[0-9a-f-]{36}@/, ".11111111-2222-4333-8444-555555555555@" ),
			JSON.stringify( {
				...saved,
				editId: crypto.randomUUID(),
				view: { ...saved.view, name: "Keep me" },
			} )
		);
	}, approved.key );
	async function login( role: "owner" | "editor" ) {
		await page.goto( "/login" );
		await page.getByLabel( "Username" ).fill( testAccounts[ role ].username );
		await page.getByLabel( "Password" ).fill( testAccounts[ role ].password );
		await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
		await page.waitForURL( origin + "/" );
	}
	await login( "owner" );
	await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
	await expect.poll( () => keptNames( page ) ).toEqual( [ "Keep me" ] );
	await expect( leftPanel( page ) ).toHaveCount( 0 );
	await context.request.delete( origin + "/api/session" );
	await login( "editor" );
	await expect( leftPanel( page ).getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Keep me" ] );
	await context.close();
} );
