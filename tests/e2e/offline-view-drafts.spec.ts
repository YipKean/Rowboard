import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { resetServerData } from "../support/serverViews";
import {
	desktopViewport,
	openEditor,
	openSettings,
	phoneViewport,
	savedName,
	saveViewName,
} from "../support/viewDrafts";

async function waitForServiceWorker( page: Page ) {
	await page.evaluate( async () => {
		await navigator.serviceWorker.ready;
		if ( navigator.serviceWorker.controller ) {
			return;
		}
		await new Promise<void>( ( resolve, reject ) => {
			const timeout = window.setTimeout(
				() => reject( new Error( "Service worker did not control the page" ) ),
				10_000
			);
			navigator.serviceWorker.addEventListener(
				"controllerchange",
				() => {
					window.clearTimeout( timeout );
					resolve();
				},
				{ once: true }
			);
		} );
	} );
}

function trackViewWrites( page: Page ) {
	const writes: string[] = [];
	page.on( "request", ( request ) => {
		const url = new URL( request.url() );
		if ( url.pathname === "/api/views" && request.method() === "PUT" ) {
			writes.push( request.postData() ?? "" );
		}
	} );
	return writes;
}

async function saveOfflineDraft( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await settings.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( settings.getByRole( "status" ) ).toHaveText(
		"Draft saved on this device. Review it before publishing."
	);
	await page.keyboard.press( "Escape" );
	await expect( page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "offline view drafts survive a root reload and stay reviewable when another device saves first", async ( {
	browser,
} ) => {
	test.setTimeout( 60_000 );
	const phone = await openEditor( browser, phoneViewport );
	let desktop: { context: BrowserContext; page: Page } | undefined;
	try {
		await waitForServiceWorker( phone.page );
		const baseName         = "Shared overview";
		const latestServerName = "Desktop revision";
		const draftName        = "Phone offline draft";

		await expect(
			( await openSettings( phone.page ) ).getByRole( "textbox", { name: "View name", exact: true } )
		).toHaveValue( "Overview" );
		await phone.page.keyboard.press( "Escape" );
		const baseSettings = await saveViewName( phone.page, baseName );
		await expect( baseSettings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		await expect.poll( savedName ).toBe( baseName );
		await phone.page.keyboard.press( "Escape" );

		await phone.context.setOffline( true );
		await saveOfflineDraft( phone.page, draftName );
		await phone.page.reload();
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
		expect( await savedName() ).toBe( baseName );

		desktop               = await openEditor( browser, desktopViewport );
		await expect(
			( await openSettings( desktop.page ) ).getByRole( "textbox", { name: "View name", exact: true } )
		).toHaveValue( baseName );
		await desktop.page.keyboard.press( "Escape" );
		const desktopSettings = await saveViewName( desktop.page, latestServerName );
		await expect( desktopSettings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		await expect.poll( savedName ).toBe( latestServerName );
		expect( await desktop.page.evaluate( () => navigator.onLine ) ).toBe( true );

		await phone.context.setOffline( false );
		await expect( phone.page.getByText( /Server view changed/ ) ).toBeVisible();
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
		expect( await savedName() ).toBe( latestServerName );

		// The checked server version is this device's offline copy now, beside the separate draft.
		await phone.context.setOffline( true );
		await phone.page.reload();
		await expect(
			( await openSettings( phone.page ) ).getByRole( "textbox", { name: "View name", exact: true } )
		).toHaveValue( latestServerName );
		await phone.page.keyboard.press( "Escape" );
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
		await phone.context.setOffline( false );
		await expect( phone.page.getByText( /Server view changed/ ) ).toBeVisible();

		await phone.page.getByRole( "button", { name: "Review draft", exact: true } ).click();
		const review = phone.page.getByRole( "dialog" );
		await expect( review ).toContainText( draftName );
		await expect( review.getByText( "Server view changed", { exact: true } ) ).toBeVisible();
		await expect( review.getByRole( "button", { name: "Publish draft" } ) ).toHaveCount( 0 );
		expect( await review.evaluate( ( dialog ) => dialog.scrollWidth <= dialog.clientWidth ) ).toBe( true );
		await phone.page.keyboard.press( "Escape" );
		await expect( review ).toBeHidden();

		await phone.page.setViewportSize( desktopViewport );
		await phone.page.getByRole( "button", { name: "Sign out", exact: true } ).click();
		const confirmation = phone.page.getByRole( "dialog", { name: "Sign out?", exact: true } );
		await expect( confirmation ).toContainText( "workspace edits the server does not have yet" );
		await confirmation.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect( confirmation ).toBeHidden();
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();

		await phone.page.getByRole( "button", { name: "Sign out", exact: true } ).click();
		await phone.page
			.getByRole( "dialog", { name: "Sign out?", exact: true } )
			.getByRole( "button", { name: "Sign out and discard local workspace edits", exact: true } )
			.click();
		await expect( phone.page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toHaveCount( 0 );
		expect(
			await phone.page.evaluate( () =>
				Object.keys( localStorage ).filter( ( key ) =>
					key.startsWith( "general-data-dashboard.offline-view-draft." )
				)
			)
		).toEqual( [] );
		expect( await savedName() ).toBe( latestServerName );
	} finally {
		await Promise.all( [ phone.context.close(), desktop?.context.close() ] );
	}
} );

test( "reconnecting does not publish a saved view draft until its owner explicitly publishes it", async ( {
	browser,
} ) => {
	test.setTimeout( 60_000 );
	const phone = await openEditor( browser, phoneViewport );
	try {
		await waitForServiceWorker( phone.page );
		const baseName  = "Shared overview";
		const draftName = "Phone offline draft";

		const baseSettings = await saveViewName( phone.page, baseName );
		await expect( baseSettings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		await expect.poll( savedName ).toBe( baseName );
		await phone.page.keyboard.press( "Escape" );

		await phone.context.setOffline( true );
		await phone.page.reload();
		await expect( phone.page.getByText( /^Offline\. Showing the last saved views/ ) ).toBeVisible();
		await saveOfflineDraft( phone.page, draftName );
		await phone.page.reload();
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();

		const reconnectWrites = trackViewWrites( phone.page );
		await phone.context.setOffline( false );
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
		await expect.poll( savedName ).toBe( baseName );
		expect( reconnectWrites ).toEqual( [] );

		await phone.page.getByRole( "button", { name: "Review draft", exact: true } ).click();
		const review  = phone.page.getByRole( "dialog" );
		await expect( review ).toContainText( draftName );
		const publish = review.getByRole( "button", { name: "Publish draft", exact: true } );
		await expect( publish ).toBeInViewport();
		expect( reconnectWrites ).toHaveLength( 0 );
		await publish.click();
		await expect.poll( savedName ).toBe( draftName );
		await expect( phone.page.getByRole( "button", { name: "Review draft", exact: true } ) ).toHaveCount( 0 );
	} finally {
		await phone.context.close();
	}
} );

test( "a draft saved offline keeps no second copy, and an edit not saved is offered after a reload", async ( {
	browser,
} ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	const kept              = () =>
		page.evaluate( () =>
			Object.keys( localStorage )
				.filter( ( key ) => key.startsWith( "general-data-dashboard.view-working-copy.v1." ) )
				.map( ( key ) => JSON.parse( localStorage.getItem( key )! ).view.name as string )
		);
	try {
		await waitForServiceWorker( page );
		const settings = await saveViewName( page, "Shared overview" );
		await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		await page.keyboard.press( "Escape" );
		await expect.poll( kept ).toEqual( [] );

		await context.setOffline( true );
		await saveOfflineDraft( page, "Kept as a draft" );
		await expect.poll( kept ).toEqual( [] );

		const editing = await openSettings( page );
		await editing.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Still editing" );
		await expect.poll( kept ).toEqual( [ "Still editing" ] );
		await page.reload();

		const left = page.getByRole( "region", { name: "Changes you did not save", exact: true } );
		await expect( left.getByRole( "heading", { level: 3 } ) ).toHaveText( [ "Still editing" ] );
		await expect( page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
		await left.getByRole( "button", { name: "Restore", exact: true } ).click();
		await expect(
			page.getByRole( "status" ).filter( { hasText: "Restored your changes to “Still editing”." } )
		).toBeFocused();
		await expect( page.getByRole( "button", { name: "Review draft", exact: true } ) ).toBeVisible();
		expect( await savedName() ).toBe( "Shared overview" );
	} finally {
		await context.close();
	}
} );
