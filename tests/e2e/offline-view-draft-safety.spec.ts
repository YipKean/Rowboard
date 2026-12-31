import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { testAccounts } from "../support/accounts";
import { withFilteredView } from "../support/emptyCheckViews";
import { resetServerData, serverOrigin as origin, signInAs } from "../support/serverViews";
import {
	desktopViewport,
	draftKeys,
	dropViewSaves,
	openEditor,
	openSettings,
	phoneViewport,
	savedName,
	saveViewName,
	viewsFile,
} from "../support/viewDrafts";
import { addFromMenu } from "../support/addMenu";

const draftSaved = "Draft saved on this device. Review it before publishing.";

async function saveBase( page: Page, name: string ) {
	const settings = await saveViewName( page, name );
	await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
}

async function saveDraft( page: Page, name: string ) {
	const settings = await saveViewName( page, name );
	await expect( settings.getByRole( "status" ) ).toHaveText( draftSaved );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
}

async function rename( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await settings.getByRole( "button", { name: "Done", exact: true } ).click();
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "a fallback shown in place of hidden server views never becomes a publishable draft", async ( {
	browser,
} ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( page, "Overview" );
		const saved    = JSON.parse( await readFile( viewsFile, "utf8" ) );
		const fallback = saved.views[ 0 ];
		// The server's only view keeps the fallback's id but needs a dataset this device does not have.
		await writeFile(
			viewsFile,
			JSON.stringify( {
				...saved,
				views: [
					{
						...fallback,
						name: "Hidden server view",
						items: fallback.items.map( ( item: object ) => ( {
							...item,
							datasetId: "missing-import",
						} ) ),
					},
				],
			} )
		);
		const hidden   = await readFile( viewsFile, "utf8" );
		await page.reload();
		await expect(
			( await openSettings( page ) ).getByRole( "textbox", { name: "View name", exact: true } )
		).toHaveValue( "Overview" );
		await page.keyboard.press( "Escape" );

		await context.setOffline( true );
		const settings = await saveViewName( page, "Fallback edit" );
		await expect( settings ).toContainText( "Could not save the view" );
		await expect( settings ).not.toContainText( draftSaved );
		expect( await draftKeys( page ) ).toEqual( [] );
		await settings.getByRole( "button", { name: "Done", exact: true } ).click();
		await context.setOffline( false );

		// A draft over the fallback, as an earlier build stored them, matches by id and revision only.
		const { revision } = await ( await context.request.get( `${ origin }/api/views` ) ).json();
		const { user }     = await ( await context.request.get( `${ origin }/api/session` ) ).json();
		await page.evaluate(
			( { scope, revision, base } ) => {
				const id = crypto.randomUUID();
				localStorage.setItem(
					`general-data-dashboard.offline-view-draft.v1.${ id }@${ scope }`,
					JSON.stringify( {
						id,
						revision,
						view: { ...base, name: "Fallback edit" },
						base,
						savedAt: new Date().toISOString(),
					} )
				);
			},
			{ scope: user.scope, revision, base: fallback }
		);
		await page.reload();
		await page.getByRole( "button", { name: "Review draft", exact: true } ).click();
		const review       = page.getByRole( "dialog", { name: "Review Fallback edit", exact: true } );
		await expect( review.getByText( "Server view changed", { exact: true } ) ).toBeVisible();
		await expect( review.getByRole( "button", { name: "Publish draft" } ) ).toHaveCount( 0 );
		expect( await readFile( viewsFile, "utf8" ) ).toBe( hidden );
	} finally {
		await context.close();
	}
} );

test( "sign-out discards only the drafts it showed and refuses a draft saved while it runs", async ( {
	browser,
} ) => {
	test.setTimeout( 90_000 );
	const { context, page: first } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( first, "Shared overview" );
		await first.evaluate( () => localStorage.setItem( "general-data-dashboard.live-record-hours.v1", "6" ) );
		const second = await context.newPage();
		await second.goto( "/" );
		await dropViewSaves( second );
		await saveDraft( second, "Draft one" );

		const signOut      = first.getByRole( "button", { name: "Sign out", exact: true } );
		const confirmation = first.getByRole( "dialog", { name: "Sign out?", exact: true } );
		const discard      = confirmation.getByRole( "button", {
			name: "Sign out and discard local workspace edits",
			exact: true,
		} );
		await signOut.click();
		await expect( confirmation ).toBeVisible();
		// Saved after the confirmation appeared, so the user has not agreed to discard it yet.
		await saveDraft( second, "Draft two" );
		await discard.click();
		await expect( confirmation ).toContainText(
			"New workspace edits were saved after you chose to sign out"
		);
		await confirmation.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect( confirmation ).toBeHidden();
		await expect( signOut ).toBeVisible();
		expect( await draftKeys( first ) ).toHaveLength( 2 );

		await first.route( "**/api/session", ( route ) =>
			route.request().method() === "DELETE"
				? route.fulfill( { status: 500, body: "" } )
				: route.continue()
		);
		await signOut.click();
		await discard.click();
		await expect( first.getByText( "Could not sign out. Try again.", { exact: true } ) ).toBeVisible();
		expect( await draftKeys( first ) ).toHaveLength( 2 );
		await first.unroute( "**/api/session" );

		// Hold the logout request, then save a third draft in the other tab while it is out.
		let release!: () => void;
		let logoutSent!: () => void;
		const held     = new Promise<void>( ( resolve ) => ( release = resolve ) );
		const sent     = new Promise<void>( ( resolve ) => ( logoutSent = resolve ) );
		await first.route( "**/api/session", async ( route ) => {
			if ( route.request().method() === "DELETE" ) {
				logoutSent();
				await held;
			}
			await route.continue();
		} );
		await signOut.click();
		await expect( confirmation ).toBeVisible();
		await discard.click();
		await sent;
		const settings = await openSettings( second );
		await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( "Draft three" );
		await second.evaluate( () => {
			new MutationObserver( ( mutations ) => {
				for ( const mutation of mutations ) {
					const text =
						mutation.type === "characterData"
							? mutation.target.textContent
							: [ ...mutation.addedNodes ].map( ( node ) => node.textContent ).join( " " );
					if ( text?.includes( "Draft saved on this device" ) ) {
						sessionStorage.setItem( "draft-reported", text );
					}
				}
			} ).observe( document.body, { subtree: true, childList: true, characterData: true } );
		} );
		await settings.getByRole( "button", { name: "Save view", exact: true } ).click();
		await expect
			.poll( () =>
				second.evaluate(
					async () =>
						( await navigator.locks.query() ).pending?.filter( ( lock ) =>
							lock.name?.startsWith( "general-data-dashboard.account-edits." )
						).length ?? 0
				)
			)
			// The sign-out observer, this tab's copy of the typed name and the attempted save wait for the lock.
			.toBe( 3 );
		release();

		await expect( first.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
		await expect.poll( () => draftKeys( first ) ).toEqual( [] );
		expect( await second.evaluate( () => sessionStorage.getItem( "draft-reported" ) ) ).toBeNull();
		expect(
			await first.evaluate( () => localStorage.getItem( "general-data-dashboard.live-record-hours.v1" ) )
		).toBe( "6" );
		expect( await savedName() ).toBe( "Shared overview" );
	} finally {
		await context.close();
	}
} );

test( "publishing waits for unsaved view edits and reports itself apart from them", async ( { browser } ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( page, "Shared overview" );
		await dropViewSaves( page );
		await saveDraft( page, "Offline edit" );
		await page.unroute( "**/api/views" );
		await expect( page.getByText( "Ready to publish", { exact: true } ) ).toBeVisible();

		await rename( page, "Unsaved rename" );
		await expect( page.getByText( "Waiting for unsaved changes", { exact: true } ) ).toBeVisible();
		const reviewButton = page.getByRole( "button", { name: "Review draft", exact: true } );
		await reviewButton.click();
		const review       = page.getByRole( "dialog", { name: "Review Offline edit", exact: true } );
		await expect( review ).toContainText( "Save or discard the unsaved changes to your views first" );
		await expect( review.getByRole( "button", { name: "Publish draft" } ) ).toHaveCount( 0 );
		await page.keyboard.press( "Escape" );
		expect( await savedName() ).toBe( "Shared overview" );
		await expect( page.locator( "[data-dirty='true']" ).first() ).toBeVisible();
		await expect( page.getByText( /^Saved\./ ) ).toHaveCount( 0 );

		// Nothing unsaved again. The offline copy cannot be written, which the result must say.
		await rename( page, "Shared overview" );
		await expect( page.getByText( "Ready to publish", { exact: true } ) ).toBeVisible();
		const puts: string[] = [];
		page.on( "request", ( request ) => {
			if ( request.method() === "PUT" && new URL( request.url() ).pathname === "/api/views" ) {
				puts.push( request.url() );
			}
		} );
		await page.evaluate( () => {
			const setItem             = Storage.prototype.setItem;
			Storage.prototype.setItem = function ( key: string, value: string ) {
				if ( key.includes( "view-config-server" ) && !sessionStorage.getItem( "quota-restored" ) ) {
					throw new DOMException( "Full", "QuotaExceededError" );
				}
				return setItem.call( this, key, value );
			};
		} );
		await reviewButton.click();
		await review.getByRole( "button", { name: "Publish draft", exact: true } ).click();
		const notice         = page.getByText( /^Published Offline edit to the workspace\./ );
		await expect( notice ).toContainText( "offline copy could not be updated" );
		await expect( notice ).toBeFocused();
		await expect.poll( savedName ).toBe( "Offline edit" );
		await expect( page.getByText( /^Saved\./ ) ).toHaveCount( 0 );
		await page.evaluate( () => sessionStorage.setItem( "quota-restored", "yes" ) );
		await page.getByRole( "button", { name: "Retry offline copy" } ).click();
		await expect( notice ).toHaveText( "Published Offline edit to the workspace." );
		const latest         = await ( await context.request.get( `${ origin }/api/views` ) ).json();
		const cached         = await page.evaluate( () => {
			const key = Object.keys( localStorage ).find( ( key ) => key.includes( "view-config-server" ) )!;
			return JSON.parse( localStorage.getItem( key )! );
		} );
		expect( cached.revision ).toBe( latest.revision );
		expect( cached.config.views[ 0 ].name ).toBe( "Offline edit" );
		expect( puts ).toHaveLength( 1 );
	} finally {
		await context.close();
	}
} );

for ( const reducedMotion of [ "no-preference", "reduce" ] as const ) {
	test( `publishing moves focus to the result and keeps other drafts (motion: ${ reducedMotion })`, async ( {
		browser,
	} ) => {
		const { context, page } = await openEditor( browser, desktopViewport );
		try {
			await page.emulateMedia( { reducedMotion } );
			for ( const [ name, others ] of [
				[ "Second edit", 1 ],
				[ "Only edit", 0 ],
			] as const ) {
				await saveBase( page, `Base for ${ name }` );
				await dropViewSaves( page );
				if ( others ) {
					await saveDraft( page, "First edit" );
				}
				await saveDraft( page, name );
				await page.unroute( "**/api/views" );
				const draft  = page
					.getByRole( "listitem" )
					.filter( { has: page.getByRole( "heading", { name, exact: true } ) } );
				const button = draft.getByRole( "button", { name: "Review draft", exact: true } );
				await expect( draft.getByText( "Ready to publish", { exact: true } ) ).toBeVisible();

				// Closing without publishing still returns to the button that opened the draft.
				await button.click();
				const review = page.getByRole( "dialog", { name: `Review ${ name }`, exact: true } );
				await review.getByRole( "button", { name: "Close", exact: true } ).click();
				await expect( page.locator( "dialog[open]" ) ).toHaveCount( 0 );
				await expect( button ).toBeFocused();

				await button.click();
				await review.getByRole( "button", { name: "Publish draft", exact: true } ).click();
				await expect( page.locator( "dialog[open]" ) ).toHaveCount( 0 );
				await expect(
					page.getByText( `Published ${ name } to the workspace.`, { exact: true } )
				).toBeFocused();
				expect( await savedName() ).toBe( name );
				expect( await draftKeys( page ) ).toHaveLength( others );
				await expect( page.getByText( "First edit", { exact: true } ) ).toHaveCount( others );
				// Leave no draft behind for the round with only one.
				await page.evaluate( () => {
					for ( const key of Object.keys( localStorage ) ) {
						if ( key.includes( "offline-view-draft.v1." ) ) {
							localStorage.removeItem( key );
						}
					}
				} );
				await page.reload();
			}
		} finally {
			await context.close();
		}
	} );
}

test( "a draft waits, and stays, while the server views need a newer build", async ( { browser } ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( page, "Shared overview" );
		await dropViewSaves( page );
		await saveDraft( page, "Waiting edit" );
		await page.unroute( "**/api/views" );
		const newer  = JSON.stringify(
			withFilteredView( JSON.parse( await readFile( viewsFile, "utf8" ) ), "addedLater", "chart" )
		);
		await writeFile( viewsFile, newer );
		await page.reload();
		await expect( page.getByText( "Update needed", { exact: true } ) ).toBeVisible();
		await page.getByRole( "button", { name: "Review draft", exact: true } ).click();
		const review = page.getByRole( "dialog", { name: "Review Waiting edit", exact: true } );
		await expect( review ).toContainText( "Reload the page to update, then review this draft again" );
		await expect( review.getByRole( "button", { name: "Publish draft" } ) ).toHaveCount( 0 );
		expect( await draftKeys( page ) ).toHaveLength( 1 );
		expect( await readFile( viewsFile, "utf8" ) ).toBe( newer );
	} finally {
		await context.close();
	}
} );

test( "each reason a draft cannot publish yet is named, and Retry keeps focus on a phone", async ( {
	browser,
} ) => {
	const { context, page } = await openEditor( browser, phoneViewport );
	try {
		await saveBase( page, "Shared overview" );
		await dropViewSaves( page );
		await saveDraft( page, "Phone draft" );
		await page.unroute( "**/api/views" );
		const reviewButton = page.getByRole( "button", { name: "Review draft", exact: true } );
		const review       = page.getByRole( "dialog", { name: "Review Phone draft", exact: true } );
		const retry        = review.getByRole( "button", { name: "Retry", exact: true } );
		const publish      = review.getByRole( "button", { name: "Publish draft", exact: true } );

		await page.route( "**/api/views", ( route ) =>
			route.request().method() === "GET" ? route.abort( "internetdisconnected" ) : route.continue()
		);
		await page.reload();
		await expect( page.getByText( "Could not reach the server", { exact: true } ) ).toBeVisible();
		await reviewButton.click();
		await expect( retry ).toBeVisible();
		await page.unroute( "**/api/views" );
		await retry.focus();
		await page.keyboard.press( "Enter" );
		await expect( publish ).toBeFocused();

		// A publish that cannot reach the server keeps the draft and moves focus to Retry.
		await dropViewSaves( page );
		await page.keyboard.press( "Enter" );
		await expect( retry ).toBeFocused();
		await expect( review ).toContainText( "Could not reach the server" );
		expect( await review.evaluate( ( dialog ) => dialog.scrollWidth <= dialog.clientWidth ) ).toBe( true );
		await page.unroute( "**/api/views" );
		await page.keyboard.press( "Escape" );
		expect( await draftKeys( page ) ).toHaveLength( 1 );

		await page.route( "**/api/session", ( route ) => route.fulfill( { json: { enabled: true, user: null } } ) );
		await page.reload();
		await expect( page.getByText( "Sign in to publish", { exact: true } ) ).toBeVisible();
		await page.unroute( "**/api/session" );

		await page.route( "**/api/session", async ( route ) => {
			const response = await route.fetch();
			const body     = await response.json();
			await route.fulfill( { response, json: { ...body, user: { ...body.user, role: "viewer" } } } );
		} );
		await page.reload();
		await expect( page.getByText( "No edit access", { exact: true } ) ).toBeVisible();
		await expect( page.getByRole( "button", { name: "Retry", exact: true } ) ).toHaveCount( 0 );
		expect( await draftKeys( page ) ).toHaveLength( 1 );
		expect( await savedName() ).toBe( "Shared overview" );
	} finally {
		await context.close();
	}
} );

test( "resumed sign-out cleanup preserves a late draft for its original account", async ( { browser } ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( page, "Shared overview" );
		await dropViewSaves( page );
		await saveDraft( page, "Approved discard" );
		const [ approved ] = await draftKeys( page );
		await page.evaluate( ( key ) => {
			const remove                 = Storage.prototype.removeItem;
			Storage.prototype.removeItem = function ( name ) {
				if ( name === key ) {
					throw new DOMException( "Interrupted cleanup", "InvalidStateError" );
				}
				remove.call( this, name );
			};
		}, approved );
		await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
		await page.getByRole( "button", { name: "Sign out and discard local workspace edits" } ).click();
		await expect( page.getByRole( "heading", { name: "Signed out" } ) ).toBeVisible();
		await expect( page.getByRole( "button", { name: "Review draft" } ) ).toHaveCount( 0 );

		// Model a late storage event from a tab predating the locking protocol.
		const late = await page.evaluate( ( key ) => {
			const saved = JSON.parse( localStorage.getItem( key )! );
			const id    = crypto.randomUUID();
			const next  = key.replace( saved.id, id );
			localStorage.setItem(
				next,
				JSON.stringify( { ...saved, id, view: { ...saved.view, name: "Keep me" } } )
			);
			return next;
		}, approved );
		async function login( role: "owner" | "editor" ) {
			await page.goto( "/login" );
			await page.getByLabel( "Username" ).fill( testAccounts[ role ].username );
			await page.getByLabel( "Password" ).fill( testAccounts[ role ].password );
			await page.getByRole( "button", { name: "Sign in", exact: true } ).click();
			await page.waitForURL( origin + "/" );
		}
		await login( "owner" );
		await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
		await expect.poll( () => draftKeys( page ) ).toEqual( [ late ] );
		await expect( page.getByRole( "button", { name: "Review draft" } ) ).toHaveCount( 0 );
		await context.request.delete( origin + "/api/session" );
		await login( "editor" );
		await page.getByRole( "button", { name: "Review draft" } ).click();
		await expect( page.getByRole( "dialog" ) ).toContainText( "Keep me" );
	} finally {
		await context.close();
	}
} );

test( "an edit to a different view while the publish check is pending prevents the write", async ( {
	browser,
} ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	let release!: () => void;
	const hold              = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	try {
		await saveBase( page, "Shared overview" );
		await dropViewSaves( page );
		await saveDraft( page, "Phone version" );
		await page.unroute( "**/api/views" );
		await page.getByRole( "button", { name: "Review draft" } ).click();
		const publish  = page.getByRole( "button", { name: "Publish draft" } );
		await expect( publish ).toBeEnabled();
		let writes     = 0;
		await page.route( "**/api/views", async ( route ) => {
			if ( route.request().method() === "PUT" ) {
				writes++;
			} else {
				await hold;
			}
			await route.continue();
		} );
		const checking = page.waitForRequest( ( request ) => request.url().endsWith( "/api/views" ) );
		await publish.click();
		await checking;
		await page.keyboard.press( "Escape" );
		const settings = await openSettings( page );
		await settings.getByRole( "button", { name: "New view", exact: true } ).click();
		await settings.getByRole( "textbox", { name: "View name" } ).fill( "Other unsaved work" );
		await settings.getByRole( "button", { name: "Done", exact: true } ).click();
		release();
		await expect( page.getByText( "Waiting for unsaved changes", { exact: true } ) ).toBeVisible();
		await expect( ( await openSettings( page ) ).getByRole( "textbox", { name: "View name" } ) ).toHaveValue(
			"Other unsaved work"
		);
		expect( writes ).toBe( 0 );
		expect( await savedName() ).toBe( "Shared overview" );
		expect( await draftKeys( page ) ).toHaveLength( 1 );
	} finally {
		release();
		await context.close();
	}
} );

test( "a returning dataset separates an edited fallback from the restored server view", async ( {
	browser,
} ) => {
	const owner    = await browser.newContext( { baseURL: origin, viewport: desktopViewport } );
	try {
		await signInAs( owner.request, "owner" );
		const setup  = await owner.newPage();
		await setup.goto( "/" );
		await addFromMenu( setup, "Table" );
		const dialog = setup.getByRole( "dialog", { name: "Add table", exact: true } );
		await dialog
			.getByLabel( "Choose JSON or SQLite file" )
			.setInputFiles( {
				name: "inventory.json",
				mimeType: "application/json",
				buffer: Buffer.from( JSON.stringify( [ { item: "Tape" } ] ) ),
			} );
		await dialog.getByRole( "button", { name: "Import and add table" } ).click();
		await expect( setup.getByRole( "region", { name: "inventory", exact: true } ) ).toBeVisible();
		await saveBase( setup, "Real inventory" );
	} finally {
		await owner.close();
	}
	const original = JSON.parse( await readFile( viewsFile, "utf8" ) ).views[ 0 ];
	const context  = await browser.newContext( { baseURL: origin, viewport: desktopViewport } );
	try {
		await signInAs( context.request, "editor" );
		const page     = await context.newPage();
		await page.route( "**/api/datasets", ( route ) => route.abort() );
		await page.goto( "/" );
		const hidden   = page.getByText( /Hidden here, still saved/ );
		await expect( hidden ).toBeVisible();
		await rename( page, "Edited fallback" );
		await page.unroute( "**/api/datasets" );
		await page.evaluate( () => window.dispatchEvent( new Event( "online" ) ) );
		await expect( hidden ).toBeHidden();
		await dropViewSaves( page );
		const settings = await saveViewName( page, "Edited fallback" );
		await expect( settings ).toContainText( "Could not save the view" );
		expect( await draftKeys( page ) ).toEqual( [] );
		await page.unroute( "**/api/views" );
		await settings.getByRole( "button", { name: "Save view", exact: true } ).click();
		await expect( settings.getByRole( "status" ) ).toHaveText( /^Saved\./ );
		const saved    = JSON.parse( await readFile( viewsFile, "utf8" ) );
		expect( saved.views ).toHaveLength( 2 );
		expect( saved.views[ 0 ] ).toEqual( original );
		expect( saved.views[ 1 ].id ).not.toBe( original.id );
		expect( saved.views[ 1 ].name ).toBe( "Edited fallback" );
	} finally {
		await context.close();
	}
} );

test( "a refused sign-out record prevents DELETE and leaves the account intact", async ( { browser } ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	try {
		await saveBase( page, "Keep this view" );
		let deletes = 0;
		await page.route( "**/api/session", ( route ) => {
			if ( route.request().method() === "DELETE" ) {
				deletes++;
			}
			return route.continue();
		} );
		await page.evaluate( () => {
			const set                 = Storage.prototype.setItem;
			Storage.prototype.setItem = function ( key, value ) {
				if ( key.includes( "workspace-leaving" ) ) {
					throw new DOMException( "Simulated quota", "QuotaExceededError" );
				}
				set.call( this, key, value );
			};
		} );
		await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
		await expect( page.getByText( "Could not sign out. Try again." ) ).toBeVisible();
		expect( deletes ).toBe( 0 );
		await page.reload();
		await expect( page.getByRole( "button", { name: "Sign out", exact: true } ) ).toBeVisible();
	} finally {
		await context.close();
	}
} );

for ( const failure of [ "missing response", "cleanup quota" ] ) {
	test( "sign-out stays hidden across offline reload after " + failure, async ( { browser } ) => {
		const { context, page } = await openEditor( browser, desktopViewport );
		try {
			await saveBase( page, "Private cache" );
			await dropViewSaves( page );
			await saveDraft( page, "Approved draft" );
			let deletes = 0;
			await page.route( "**/api/session", async ( route ) => {
				if ( route.request().method() !== "DELETE" ) {
					return route.continue();
				}
				deletes++;
				if ( failure === "missing response" ) {
					await route.fetch();
					return route.abort();
				}
				return route.continue();
			} );
			if ( failure === "cleanup quota" ) {
				await page.evaluate( () => {
					const set                 = Storage.prototype.setItem;
					Storage.prototype.setItem = function ( key, value ) {
						if ( key.includes( "workspace-cleanup" ) ) {
							throw new DOMException( "Simulated quota", "QuotaExceededError" );
						}
						set.call( this, key, value );
					};
				} );
			}
			await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
			await page.getByRole( "button", { name: "Sign out and discard local workspace edits" } ).click();
			const retry = page.getByRole( "button", { name: "Try again", exact: true } );
			await expect( retry ).toBeVisible();
			await page.route( "**/api/session", ( route ) => route.abort() );
			await page.reload();
			await expect( retry ).toBeVisible();
			await expect( page.getByRole( "button", { name: "Review draft" } ) ).toHaveCount( 0 );
			expect( await draftKeys( page ) ).toHaveLength( 1 );
			await page.unroute( "**/api/session" );
			await page.route( "**/api/session", ( route ) => {
				if ( route.request().method() === "DELETE" ) {
					deletes++;
				}
				return route.continue();
			} );
			await retry.click();
			await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
			expect( deletes ).toBe( 1 );
			expect( await draftKeys( page ) ).toEqual( [] );
		} finally {
			await context.close();
		}
	} );
}

for ( const locks of [ true, false ] ) {
	test( "a delayed tab cannot roll back an offline copy, Web Locks " + locks, async ( { browser } ) => {
		const { context, page } = await openEditor( browser, desktopViewport );
		let release!: () => void;
		const held              = new Promise<void>( ( resolve ) => ( release = resolve ) );
		try {
			await saveBase( page, "Old" );
			if ( !locks ) {
				await context.addInitScript( () =>
					Object.defineProperty( navigator, "locks", { value: undefined } )
				);
				await page.reload();
			}
			const slow   = await context.newPage();
			let captured!: () => void;
			const read   = new Promise<void>( ( resolve ) => ( captured = resolve ) );
			await slow.route( "**/api/views", async ( route ) => {
				const response = await route.fetch();
				captured();
				await held;
				await route.fulfill( { response } );
			} );
			await slow.goto( "/" );
			await read;
			await saveBase( page, "New" );
			const latest = await ( await context.request.get( origin + "/api/views" ) ).json();
			release();
			await expect( slow.getByRole( "button", { name: "Save view", exact: true } ) ).toBeEnabled();
			const cached = await slow.evaluate( () => {
				const key = Object.keys( localStorage ).find( ( name ) =>
					name.startsWith( "general-data-dashboard.view-config-server.v1@" )
				)!;
				return JSON.parse( localStorage.getItem( key )! );
			} );
			expect( cached.revision ).toBe( latest.revision );
			expect( cached.config.views[ 0 ].name ).toBe( "New" );
		} finally {
			release();
			await context.close();
		}
	} );
}

test( "without Web Locks an interrupted request waits for explicit retry before ending the live session", async ( {
	browser,
} ) => {
	const { context, page } = await openEditor( browser, desktopViewport );
	try {
		await context.addInitScript( () => Object.defineProperty( navigator, "locks", { value: undefined } ) );
		await page.reload();
		await saveBase( page, "Still signed in" );
		await dropViewSaves( page );
		await saveDraft( page, "Keep while uncertain" );
		let deletes = 0;
		await page.route( "**/api/session", ( route ) => {
			if ( route.request().method() === "DELETE" ) {
				deletes++;
				if ( deletes === 1 ) {
					return route.abort();
				}
			}
			return route.continue();
		} );
		await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
		await page.getByRole( "button", { name: "Sign out and discard local workspace edits" } ).click();
		const retry = page.getByRole( "button", { name: "Try again", exact: true } );
		await expect( retry ).toBeVisible();
		await page.reload();
		await expect( retry ).toBeVisible();
		await expect( page.getByRole( "button", { name: "Review draft" } ) ).toHaveCount( 0 );
		expect( deletes ).toBe( 1 );
		expect( await draftKeys( page ) ).toHaveLength( 1 );
		expect( ( await context.request.get( origin + "/api/views" ) ).status() ).toBe( 200 );
		await retry.click();
		await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
		expect( deletes ).toBe( 2 );
		await expect.poll( () => draftKeys( page ) ).toEqual( [] );
	} finally {
		await context.close();
	}
} );
