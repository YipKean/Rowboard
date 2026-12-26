import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { testAccounts, type TestRole } from "../support/accounts";
import { resetServerData, serverOrigin as origin, serverViewsDir, signInAs } from "../support/serverViews";
import { MIN_TARGET } from "../support/targetSize";

async function openAs( browser: Browser, role?: TestRole ) {
	const context = await browser.newContext( { baseURL: origin } );
	if ( role ) {
		await signInAs( context.request, role );
	}
	const page    = await context.newPage();
	await page.goto( "/" );
	return { context, page };
}

function settingsDialog( page: Page ) {
	return page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
}

async function openSettings( page: Page ) {
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	return settingsDialog( page );
}

async function createList( page: Page, name: string ) {
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByLabel( "Lookup name" ).fill( name );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	await expect( page.getByRole( "article" ).filter( { hasText: name } ) ).toBeVisible();
}

async function savedFile( name: string ) {
	try {
		return JSON.parse( await readFile( path.join( serverViewsDir, name ), "utf8" ) );
	} catch {
		return null;
	}
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "signing in on /login shows the account in the utility bar, and Sign out ends the session", async ( {
	browser,
} ) => {
	const { page } = await openAs( browser );
	await page.getByRole( "link", { name: "Sign in", exact: true } ).click();
	await expect( page ).toHaveURL( `${ origin }/login?next=/` );
	await page.getByLabel( "Username" ).fill( testAccounts.editor.username );
	await page.getByLabel( "Password" ).fill( "not-the-password" );
	await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
	await expect( page.locator( "form" ).getByRole( "alert" ) ).toHaveText( "Wrong username or password." );

	await page.getByLabel( "Password" ).fill( testAccounts.editor.password );
	await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
	await expect( page ).toHaveURL( `${ origin }/` );
	await expect( page.getByText( "editor1 · Editor", { exact: true } ) ).toBeVisible();
	expect( ( await page.request.get( `${ origin }/api/views` ) ).status() ).toBe( 200 );

	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await expect( page.getByText( "editor1 · Editor" ) ).toHaveCount( 0 );
	expect( ( await page.request.get( `${ origin }/api/views` ) ).status() ).toBe( 401 );
} );

test( "after 5 wrong passwords /login says how long to wait", async ( { browser } ) => {
	const { page } = await openAs( browser );
	await page.goto( "/login" );
	// A name no other spec uses, because the lock lasts past this test.
	await page.getByLabel( "Username" ).fill( "lockout-check" );
	await page.getByLabel( "Password" ).fill( "not-the-password" );
	const alert    = page.locator( "form" ).getByRole( "alert" );
	for ( let attempt = 0; attempt < 5; attempt++ ) {
		await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
		await expect( alert ).toHaveText( "Wrong username or password." );
		await expect( page.getByRole( "button", { name: "Sign in", exact: true } ) ).toBeEnabled();
	}
	const answer   = page.waitForResponse( ( response ) => response.url().endsWith( "/api/session" ) );
	await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
	expect( ( await answer ).status() ).toBe( 429 );
	await expect( alert ).toHaveText( "Too many sign-in attempts. Try again in 1 minute." );
} );

test( "sign-in returns only to a same-origin path, and /login says who is signed in", async ( { browser } ) => {
	const { page } = await openAs( browser );
	await page.goto( "/login?next=//evil.example/path" );
	await page.getByLabel( "Username" ).fill( testAccounts.owner.username );
	await page.getByLabel( "Password" ).fill( testAccounts.owner.password );
	await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
	await expect( page ).toHaveURL( `${ origin }/` );

	await page.goto( "/login" );
	await expect( page.getByText( "You are signed in as owner1 (Owner)." ) ).toBeVisible();
	await expect( page.getByLabel( "Password" ) ).toHaveCount( 0 );
	await page.getByRole( "link", { name: "Back to the dashboard" } ).click();
	await expect( page ).toHaveURL( `${ origin }/` );
} );

test( "/login fits a phone and keeps its fields labelled", async ( { browser } ) => {
	const { page } = await openAs( browser );
	await page.setViewportSize( { width: 390, height: 800 } );
	await page.goto( "/login" );
	await expect( page.getByLabel( "Username" ) ).toHaveAttribute( "autocomplete", "username" );
	await expect( page.getByLabel( "Password" ) ).toHaveAttribute( "autocomplete", "current-password" );
	await expect( page.getByText( "node scripts/createOwner.mjs" ) ).toBeVisible();
	expect( await page.evaluate( () => document.documentElement.scrollWidth ) ).toBeLessThanOrEqual( 390 );
	const button   = await page.getByRole( "button", { name: "Sign in", exact: true } ).boundingBox();
	expect( button?.height ).toBeGreaterThanOrEqual( MIN_TARGET );
} );

test( "a signed-out browser keeps its cached views and review edits, and uploads them after sign-in", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "editor" );
	const settings          = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name" } ).fill( "Cached overview" );
	await settings.getByRole( "button", { name: "Save view" } ).click();
	await expect( settings.getByRole( "status" ).last() ).toHaveText( /^Saved\./ );
	expect( ( await savedFile( "views.json" ) ).views[ 0 ].name ).toBe( "Cached overview" );

	// The session ends (another tab signed out, or it expired) and the page is opened again.
	await context.request.delete( `${ origin }/api/session` );
	await page.reload();
	await expect( page.getByText( /^Signed out\. Showing the views this browser saw last/ ) ).toBeVisible();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	const signedOut = await openSettings( page );
	const name      = signedOut.getByRole( "textbox", { name: "View name" } );
	await expect( name ).toHaveValue( "Cached overview" );
	await name.fill( "Edited while signed out" );
	await signedOut.getByRole( "button", { name: "Save view" } ).click();
	await expect( signedOut.getByRole( "alert" ) ).toHaveText( "Sign in to save views to the workspace." );
	expect( ( await savedFile( "views.json" ) ).views[ 0 ].name ).toBe( "Cached overview" );
	const refused   = await page.request.put( `${ origin }/api/views`, {
		data: { baseRevision: "", config: { version: 1 } },
	} );
	expect( refused.status() ).toBe( 401 );
	await signedOut.getByRole( "button", { name: "Done", exact: true } ).click();

	await createList( page, "Written signed out" );
	await expect( page.getByRole( "alert" ).first() ).toContainText( "Sign in to save review changes" );
	expect( await savedFile( "review.json" ) ).toBeNull();

	await signInAs( context.request, "editor" );
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await expect
		.poll( async () =>
			( await savedFile( "review.json" ) )?.lookups.map( ( lookup: { name: string } ) => lookup.name )
		)
		.toEqual( [ "Written signed out" ] );
	await expect( page.getByText( /Sign in to save review changes/ ) ).toHaveCount( 0 );

	// Same page, no reload: the account and the views notice follow the new session, and the draft typed
	// while signed out saves against the revision this browser last saw.
	await expect( page.getByText( "editor1 · Editor", { exact: true } ) ).toBeVisible();
	await expect( page.getByText( /^Signed out\. Showing the views/ ) ).toHaveCount( 0 );
	const resumed = await openSettings( page );
	await expect( resumed.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( "Edited while signed out" );
	await resumed.getByRole( "button", { name: "Save view" } ).click();
	await expect
		.poll( async () => ( await savedFile( "views.json" ) )?.views[ 0 ].name )
		.toBe( "Edited while signed out" );
	await resumed.getByRole( "button", { name: "Done", exact: true } ).click();

	// Ended elsewhere again: the utility bar stops naming the account once the tab is shown.
	await context.request.delete( `${ origin }/api/session` );
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await expect( page.getByText( "editor1 · Editor" ) ).toHaveCount( 0 );
} );

test( "a refresh asked for while a refused read is out still runs, so a sign-in elsewhere uploads edits", async ( {
	browser,
} ) => {
	// Edits made after the session expired belong to that account, so they upload when it signs in again.
	const { context, page } = await openAs( browser, "editor" );
	await expect( page.getByText( "editor1 · Editor", { exact: true } ) ).toBeVisible();
	await context.request.delete( `${ origin }/api/session` );
	await page.reload();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	await createList( page, "Held edit" );
	await expect( page.getByRole( "alert" ).first() ).toContainText( "Sign in to save review changes" );

	let release!: () => void;
	const held    = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	let holding   = true;
	await page.route( "**/api/review", async ( route ) => {
		if ( !holding || route.request().method() !== "GET" ) {
			await route.continue();
			return;
		}
		holding = false;
		await held;
		// This read left before the sign-in, so it comes back refused.
		await route.fulfill( {
			status: 401,
			json: { error: "Sign in to use the workspace.", signedIn: false },
		} );
	} );
	const reading = page.waitForRequest(
		( request ) => request.url().endsWith( "/api/review" ) && request.method() === "GET"
	);
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await reading;
	await signInAs( context.request, "editor" );
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	release();
	await expect
		.poll( async () =>
			( await savedFile( "review.json" ) )?.lookups.map( ( lookup: { name: string } ) => lookup.name )
		)
		.toEqual( [ "Held edit" ] );
} );

test( "without JavaScript, submitting /login never puts the password in the URL", async ( { browser } ) => {
	const context = await browser.newContext( { baseURL: origin, javaScriptEnabled: false } );
	const page    = await context.newPage();
	await page.goto( "/login" );
	await page.getByLabel( "Username" ).fill( testAccounts.owner.username );
	await page.getByLabel( "Password" ).fill( testAccounts.owner.password );
	const sent    = page.waitForRequest( ( request ) => request.isNavigationRequest() );
	await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
	const request = await sent;
	expect( request.method() ).toBe( "POST" );
	expect( request.url() ).not.toContain( testAccounts.owner.password );
	await context.close();
} );

test( "a viewer cannot save views or review changes, and the server refuses both", async ( { browser } ) => {
	// Two saved views, so Delete view is disabled for the role and not because one view must stay.
	const editor = await openAs( browser, "editor" );
	const draft  = await openSettings( editor.page );
	await draft.getByRole( "button", { name: "New view", exact: true } ).click();
	await draft.getByRole( "textbox", { name: "View name" } ).fill( "Second view" );
	await draft.getByRole( "button", { name: "Save view" } ).click();
	await expect.poll( async () => ( await savedFile( "views.json" ) )?.views.length ).toBe( 2 );
	await editor.context.close();

	const { page } = await openAs( browser, "viewer" );
	await expect( page.getByText( "viewer1 · Viewer", { exact: true } ) ).toBeVisible();
	await expect( page.getByRole( "button", { name: "Save view", exact: true } ) ).toBeDisabled();
	await expect(
		page.getByText( "Viewers cannot save views or review changes to the workspace." )
	).toBeVisible();
	const settings = await openSettings( page );
	await expect( settings.getByRole( "button", { name: "Save view", exact: true } ) ).toBeDisabled();
	await expect( settings.getByRole( "button", { name: "Delete view", exact: true } ) ).toBeDisabled();
	await expect(
		settings.getByText( "Viewers cannot save views or review changes to the workspace." )
	).toBeVisible();
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();

	const put = page.waitForResponse(
		( response ) => response.url().endsWith( "/api/review" ) && response.request().method() === "PUT"
	);
	await createList( page, "Viewer list" );
	expect( ( await put ).status() ).toBe( 403 );
	await expect( page.getByRole( "alert" ).first() ).toContainText( "Viewers cannot save review changes" );
	expect( await savedFile( "review.json" ) ).toBeNull();

	const views  = await page.request.put( `${ origin }/api/views`, {
		data: { baseRevision: "", config: { version: 1 } },
	} );
	expect( views.status() ).toBe( 403 );
	expect( ( await page.request.get( `${ origin }/api/views` ) ).status() ).toBe( 200 );
	const fields = await page.request.post( `${ origin }/api/source-fields`, {
		data: { datasetId: "notifications", fields: [ { id: "@a", path: [ "a" ], label: "A", type: "text" } ] },
	} );
	expect( fields.status() ).toBe( 200 );
} );
