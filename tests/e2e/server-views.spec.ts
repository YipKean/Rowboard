import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { withFilteredView } from "../support/emptyCheckViews";
import { resetServerData, serverOrigin as origin, serverViewsDir, signInAs } from "../support/serverViews";

async function openDevice( browser: Browser ) {
	const context  = await browser.newContext( { baseURL: origin } );
	await signInAs( context.request );
	const page     = await context.newPage();
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	return { page, settings, name: settings.getByRole( "textbox", { name: "View name" } ) };
}

async function rename( page: Page, value: string ) {
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await settings.getByRole( "textbox", { name: "View name" } ).fill( value );
	await settings.getByRole( "button", { name: "Save view" } ).click();
}

const viewsFile = path.join( serverViewsDir, "views.json" );

async function savedName() {
	try {
		return JSON.parse( await readFile( path.join( serverViewsDir, "views.json" ), "utf8" ) ).views[ 0 ].name;
	} catch {
		return null;
	}
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "a view saved on one device opens on another and a stale save is refused", async ( { browser } ) => {
	const laptop = await openDevice( browser );
	await expect( laptop.name ).toHaveValue( "Overview" );
	await rename( laptop.page, "Shared overview" );
	await expect( laptop.settings.getByRole( "status" ) ).toHaveText(
		"Saved. Other devices get it the next time they open the dashboard."
	);
	const file   = JSON.parse( await readFile( path.join( serverViewsDir, "views.json" ), "utf8" ) );
	expect( file.views[ 0 ].name ).toBe( "Shared overview" );
	expect( JSON.stringify( file ) ).not.toContain( "token" );

	const phone = await openDevice( browser );
	await expect( phone.name ).toHaveValue( "Shared overview" );
	await rename( phone.page, "Phone overview" );
	await expect( phone.settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );

	await rename( laptop.page, "Laptop overview" );
	await expect( laptop.settings.getByRole( "status" ) ).toHaveText(
		"Not saved. This view changed on another device or tab."
	);
	// The edit stays on the refused device, to keep as a copy or to give up.
	await expect( laptop.name ).toHaveValue( "Laptop overview" );
	const kept = JSON.parse( await readFile( path.join( serverViewsDir, "views.json" ), "utf8" ) );
	expect( kept.views[ 0 ].name ).toBe( "Phone overview" );

	await laptop.page.reload();
	await laptop.page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await expect( laptop.name ).toHaveValue( "Phone overview" );
} );

test( "an account's cached views move to the server when its copy there was removed", async ( { browser } ) => {
	const { page } = await openDevice( browser );
	await rename( page, "Saved first" );
	await expect( page.getByRole( "dialog" ).getByRole( "status" ) ).toHaveText( /^Saved\./ );
	const saved    = await page.evaluate( async () => ( await fetch( "/api/views" ) ).json() );
	const config   = { ...saved.config, views: [ { ...saved.config.views[ 0 ], name: "From this browser" } ] };
	await page.evaluate( ( value ) => {
		const scope = localStorage
			.getItem( "general-data-dashboard.workspace-scope.v1" )!
			.slice( "account:".length );
		localStorage.setItem(
			`general-data-dashboard.view-config-server.v1@${ scope }`,
			JSON.stringify( { config: value, revision: "before-reset" } )
		);
	}, config );
	await resetServerData();
	await page.reload();
	await expect.poll( savedName ).toBe( "From this browser" );

	const other = await openDevice( browser );
	await expect( other.name ).toHaveValue( "From this browser" );
} );

test( "the views API refuses non-JSON writes and invalid views", async ( { request } ) => {
	await signInAs( request );
	const form           = await request.put( `${ origin }/api/views`, {
		headers: { "Content-Type": "text/plain" },
		data: "{}",
	} );
	expect( form.status() ).toBe( 415 );
	const invalid        = await request.put( `${ origin }/api/views`, {
		data: { baseRevision: "", config: { version: 1 } },
	} );
	expect( invalid.status() ).toBe( 400 );
	const changedAccount = await request.put( `${ origin }/api/views`, {
		headers: { "X-Workspace-Scope": "different-account" },
		data: { baseRevision: "", config: { version: 1 } },
	} );
	expect( changedAccount.status() ).toBe( 403 );
} );

test( "a draft survives a refused publish and stays with its editor across an account change", async ( {
	browser,
} ) => {
	const { page, settings } = await openDevice( browser );
	const context            = page.context();
	await rename( page, "Shared version" );
	await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
	await context.setOffline( true );
	await rename( page, "Private draft" );
	await expect( settings.getByRole( "status" ) ).toContainText( "Draft saved" );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await context.setOffline( false );
	const review             = page.getByRole( "button", { name: "Review draft" } );
	await review.click();
	const publish            = page.getByRole( "button", { name: "Publish draft" } );
	await expect( publish ).toBeEnabled();
	const puts: number[]     = [];
	await page.route( "**/api/views", ( route ) => {
		if ( route.request().method() !== "PUT" ) {
			return route.continue();
		}
		puts.push( 401 );
		return route.fulfill( { status: 401, json: {} } );
	} );
	await publish.click();
	await expect.poll( () => puts.length ).toBe( 1 );
	await expect( publish ).toBeHidden();
	expect( await savedName() ).toBe( "Shared version" );

	await page.reload();
	await review.click();
	await expect( publish ).toBeEnabled();
	// A role change while reviewing must stop the write before any view data leaves the page.
	await page.route( "**/api/session", async ( route ) => {
		const response = await route.fetch();
		const body     = await response.json();
		await route.fulfill( { response, json: { ...body, user: { ...body.user, role: "viewer" } } } );
	} );
	await publish.click();
	await expect( publish ).toBeHidden();
	expect( puts ).toHaveLength( 1 );
	await page.unroute( "**/api/session" );
	await page.reload();
	await review.click();
	await expect( publish ).toBeEnabled();
	// A different authorized editor/owner cookie is not permission to send this draft.
	await signInAs( context.request, "owner" );
	await publish.click();
	await expect( publish ).toBeHidden();
	expect( puts ).toHaveLength( 1 );
	await page.reload();
	await expect( page.getByRole( "button", { name: "Workspace settings", exact: true } ) ).toBeVisible();
	await expect( review ).toHaveCount( 0 );
	// Leave before switching: an open page reloads itself for a new account, which can cut off a reload from here.
	await page.goto( "about:blank" );
	await signInAs( context.request, "editor" );
	await page.goto( origin );
	await review.click();
	await expect( page.getByRole( "dialog" ) ).toContainText( "Private draft" );
	expect( await savedName() ).toBe( "Shared version" );
	await context.close();
} );

test( "a desktop save racing the draft PUT wins without losing the draft", async ( { browser } ) => {
	const phone   = await openDevice( browser );
	await rename( phone.page, "Shared base" );
	await expect( phone.settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
	const laptop  = await openDevice( browser );
	await expect( laptop.name ).toHaveValue( "Shared base" );
	await phone.page.context().setOffline( true );
	await rename( phone.page, "Phone edit" );
	await expect( phone.settings.getByRole( "status" ) ).toContainText( "Draft saved" );
	await phone.settings.getByRole( "button", { name: "Done", exact: true } ).click();
	await phone.page.context().setOffline( false );
	await phone.page.getByRole( "button", { name: "Review draft" } ).click();
	await phone.page.route( "**/api/views", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			await rename( laptop.page, "Desktop edit" );
			await expect( laptop.settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		}
		await route.continue();
	} );
	const refused = phone.page.waitForResponse(
		( response ) => response.url().endsWith( "/api/views" ) && response.status() === 409
	);
	await phone.page.getByRole( "button", { name: "Publish draft" } ).click();
	await refused;
	await expect( phone.page.getByRole( "dialog" ) ).toContainText( "Server view changed" );
	await phone.page.reload();
	await phone.page.getByRole( "button", { name: "Review draft" } ).click();
	await expect( phone.page.getByRole( "dialog" ) ).toContainText( "Phone edit" );
	await expect( phone.page.getByRole( "button", { name: "Publish draft" } ) ).toHaveCount( 0 );
	expect( await savedName() ).toBe( "Desktop edit" );
	await Promise.all( [ phone.page.context().close(), laptop.page.context().close() ] );
} );

for ( const place of [ "table", "chart" ] as const ) {
	test( `an older page cannot replace views with empty checks, Equals, relative dates or exclusions in a ${ place }`, async ( {
		browser,
	} ) => {
		const { page, settings } = await openDevice( browser );
		await rename( page, "Shared overview" );
		await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		const { request }        = page.context();
		const views              = `${ origin }/api/views`;
		const current            = { "X-View-Format": "6" };
		// Equals came with format 3, so a page that reads format 2 is refused there too.
		for ( const { operator, value, older } of [
			{ operator: "notIn", older: [ "", "1", "2", "3", "4", "unknown" ] },
			{ operator: "empty", older: [ "", "1", "unknown" ] },
			{ operator: "notEmpty", older: [ "", "1", "unknown" ] },
			{ operator: "lastMonth", older: [ "", "1", "2", "3", "unknown" ] },
			{ operator: "equals", value: "Grab", older: [ "", "1", "2", "unknown" ] },
		] ) {
			const base         = await ( await request.get( views ) ).json();
			const config       = withFilteredView(
				{ ...base.config, views: [ base.config.views[ 0 ] ] },
				operator,
				place,
				value
			);
			const saved        = await request.put( views, {
				headers: current,
				data: { baseRevision: base.revision, config },
			} );
			expect( saved.status() ).toBe( 200 );
			const { revision } = await saved.json();
			const before       = await readFile( viewsFile, "utf8" );
			const fallback     = { ...base.config, views: [ { ...base.config.views[ 0 ], name: "Fallback" } ] };

			// The revision is right, so only the format the page can read stops these.
			for ( const format of older ) {
				const refused = await request.put( views, {
					headers: format ? { "X-View-Format": format } : undefined,
					data: { baseRevision: revision, config: fallback },
				} );
				expect( refused.status() ).toBe( 409 );
				expect( ( await refused.json() ).updateRequired ).toBe( true );
			}
			const stale = await request.put( views, {
				headers: current,
				data: { baseRevision: "stale", config: fallback },
			} );
			expect( stale.status() ).toBe( 409 );
			expect( await stale.json() ).toEqual( { revision, config: JSON.parse( before ) } );
			expect( await readFile( viewsFile, "utf8" ) ).toBe( before );
			expect( ( await ( await request.get( views ) ).json() ).revision ).toBe( revision );
		}

		const viewer               = await browser.newContext();
		await signInAs( viewer.request, "viewer" );
		const { revision, config } = await ( await viewer.request.get( views ) ).json();
		const denied               = await viewer.request.put( views, {
			headers: current,
			data: { baseRevision: revision, config },
		} );
		expect( denied.status() ).toBe( 403 );
		await viewer.close();

		// This build opens both views and can still save them.
		await page.reload();
		await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
		await rename( page, "Renamed here" );
		await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		const file = JSON.parse( await readFile( viewsFile, "utf8" ) );
		expect( file.views.map( ( view: { name: string } ) => view.name ) ).toEqual( [
			"Renamed here",
			"Filtered view",
		] );
		expect( file.views[ 1 ] ).toEqual( config.views[ 1 ] );
		await page.context().close();
	} );
}

test( "views from a newer build block saving, online and offline, and stay as they are", async ( {
	browser,
} ) => {
	const { page, settings } = await openDevice( browser );
	await rename( page, "Last good view" );
	await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
	await page.evaluate( () => navigator.serviceWorker.ready.then( () => undefined ) );
	const saved              = JSON.parse( await readFile( viewsFile, "utf8" ) );
	const newer              = JSON.stringify( withFilteredView( saved, "addedLater", "table" ) );
	await writeFile( viewsFile, newer );
	const puts: string[]     = [];
	page.on( "request", ( request ) => {
		if ( request.method() === "PUT" && request.url().endsWith( "/api/views" ) ) {
			puts.push( request.url() );
		}
	} );
	const cached             = () =>
		page.evaluate( () => {
			const key = Object.keys( localStorage ).find( ( item ) => item.includes( "view-config-server" ) )!;
			return localStorage.getItem( key );
		} );
	const lastGood           = await cached();

	async function expectBlocked() {
		const save = page.getByRole( "button", { name: "Save view", exact: true } ).first();
		await expect(
			page.getByText( /saved views need a newer version of this dashboard/ ).first()
		).toBeVisible();
		await expect( save ).toBeDisabled();
		await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
		await expect( settings.getByRole( "textbox", { name: "View name" } ) ).toHaveValue( "Last good view" );
		await expect( settings.getByRole( "button", { name: "Save view", exact: true } ) ).toBeDisabled();
		await expect( settings.getByRole( "button", { name: "Delete view", exact: true } ) ).toBeDisabled();
		await settings.getByRole( "textbox", { name: "View name" } ).press( "Enter" );
		await settings.getByRole( "button", { name: "Done", exact: true } ).click();
	}

	await page.reload();
	await expectBlocked();
	expect( await cached() ).toBe( lastGood );

	// Offline the page only knows its last good copy. Back online it finds out again.
	await page.context().setOffline( true );
	await page.reload();
	await expect( page.getByText( /^Offline\./ ).first() ).toBeVisible();
	await page.context().setOffline( false );
	await page.reload();
	await expectBlocked();
	expect( puts ).toEqual( [] );
	expect( await readFile( viewsFile, "utf8" ) ).toBe( newer );
	await page.context().close();
} );
