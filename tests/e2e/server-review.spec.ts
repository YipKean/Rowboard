import { emptyState, optionIdFor, tupleKey } from "../../src/lib/review/state";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { postgresReviewOrigin, postgresReviewUrl } from "../support/postgresReview";
import { resetServerData, serverOrigin as origin, serverViewsDir, signInAs } from "../support/serverViews";

async function openLookups( browser: Browser, baseURL = origin ) {
	const context = await browser.newContext( { baseURL } );
	await signInAs( context.request, baseURL === origin ? "editor" : "owner", baseURL );
	const page    = await context.newPage();
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	return { context, page };
}

async function createList( page: Page, name: string ) {
	await page.getByLabel( "Lookup name" ).fill( name );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	await expect( list( page, name ) ).toBeVisible();
}

async function addValues( page: Page, name: string, values: string ) {
	await list( page, name )
		.getByRole( "button", { name: `Edit ${ name }`, exact: true } )
		.click();
	const dialog = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await dialog.getByLabel( /Add values/ ).fill( values );
	await dialog.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( dialog ).toBeHidden();
}

function list( page: Page, name: string ) {
	return page.getByRole( "article" ).filter( { hasText: name } );
}

async function savedLists() {
	try {
		const review = JSON.parse( await readFile( path.join( serverViewsDir, "review.json" ), "utf8" ) );
		return review.lookups.map( ( lookup: { name: string; values: string[] } ) =>
			[ lookup.name, ...lookup.values ].join( ":" )
		);
	} catch {
		return null;
	}
}

// Stands in for switching back to this device's tab or window.
async function returnTo( page: Page ) {
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "lookups saved on one device open on another, and offline edits upload when back online", async ( {
	browser,
} ) => {
	const laptop = await openLookups( browser );
	await createList( laptop.page, "Categories" );
	await expect.poll( savedLists ).toEqual( [ "Categories" ] );

	const phone = await openLookups( browser );
	await expect( list( phone.page, "Categories" ) ).toBeVisible();

	await phone.context.setOffline( true );
	await addValues( phone.page, "Categories", "Food" );
	await expect( list( phone.page, "Categories" ).getByText( "Food", { exact: true } ) ).toBeVisible();
	await expect( phone.page.getByRole( "alert" ).first() ).toContainText( "saved on this device" );
	expect( await savedLists() ).toEqual( [ "Categories" ] );

	await phone.context.setOffline( false );
	await expect.poll( savedLists ).toEqual( [ "Categories:Food" ] );
	await expect( phone.page.getByText( /saved on this device/ ) ).toHaveCount( 0 );

	await returnTo( laptop.page );
	await expect( list( laptop.page, "Categories" ).getByText( "Food", { exact: true } ) ).toBeVisible();
	await expect( laptop.page.getByRole( "alert" ).first() ).toContainText( "changed on another device" );
} );

/** Answers this page's uploads as a host with a smaller limit does. */
async function refuseUploads( page: Page ) {
	let refused = 0;
	await page.route( "**/api/review", async ( route ) => {
		if ( route.request().method() !== "PUT" ) {
			await route.fallback();
			return;
		}
		refused++;
		await route.fulfill( { status: 413, contentType: "text/plain", body: "Request Entity Too Large" } );
	} );
	return () => refused;
}

test( "changes refused as too large survive a newer copy and a reload, and can be restored or discarded", async ( {
	browser,
} ) => {
	const laptop  = await openLookups( browser );
	await createList( laptop.page, "Categories" );
	await expect.poll( savedLists ).toEqual( [ "Categories" ] );
	const phone   = await openLookups( browser );
	await expect( list( phone.page, "Categories" ) ).toBeVisible();
	const refused = await refuseUploads( phone.page );
	const panel   = () => phone.page.getByRole( "region", { name: "Review changes the server did not take" } );

	await addValues( phone.page, "Categories", "From phone" );
	await expect( phone.page.getByRole( "alert" ).first() ).toContainText( "too large to upload" );
	await expect( panel().getByRole( "heading", { name: /^Changes in use here/ } ) ).toBeVisible();
	expect( refused() ).toBe( 1 );

	await addValues( laptop.page, "Categories", "From laptop" );
	await expect.poll( savedLists ).toEqual( [ "Categories:From laptop" ] );
	// Reload before reading the newer revision, so the limit learned from the proxy is gone.
	await phone.page.reload();
	await phone.page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( list( phone.page, "Categories" ).getByText( "From laptop", { exact: true } ) ).toBeVisible();
	const copy = panel().getByRole( "listitem" ).filter( { hasText: "Changes set aside" } );
	await expect( copy ).toHaveCount( 1 );

	await phone.page.reload();
	await phone.page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( copy ).toHaveCount( 1 );
	const waiting = phone.page.waitForEvent( "download" );
	await copy.getByRole( "button", { name: "Download", exact: true } ).click();
	const saved   = JSON.parse( await readFile( await ( await waiting ).path(), "utf8" ) );
	expect( saved.lookups[ 0 ].values ).toEqual( [ "From phone" ] );

	// Signing out would remove the copy, so it asks.
	await phone.page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	const leaving = phone.page.getByRole( "dialog", { name: "Sign out?" } );
	await expect( leaving ).toContainText( "edits the server does not have yet" );
	await leaving.getByRole( "button", { name: "Cancel" } ).click();

	// Once an upload fits again, restored changes reach the workspace.
	await phone.page.unroute( "**/api/review" );
	await copy.getByRole( "button", { name: "Restore", exact: true } ).click();
	const restore = phone.page.getByRole( "dialog", { name: "Restore these changes?" } );
	await expect( restore ).toContainText( "including what others changed since" );
	await restore.getByRole( "button", { name: "Restore changes" } ).click();
	await expect.poll( savedLists ).toEqual( [ "Categories:From phone" ] );
	await expect( panel() ).toHaveCount( 0 );
	await expect(
		phone.page.getByRole( "status" ).filter( { hasText: "The changes are back in use here." } )
	).toBeVisible();

	await refuseUploads( phone.page );
	await addValues( phone.page, "Categories", "Unwanted" );
	await panel().getByRole( "button", { name: "Discard", exact: true } ).click();
	await phone.page
		.getByRole( "dialog", { name: "Discard these changes?" } )
		.getByRole( "button", { name: "Discard changes" } )
		.click();
	const outcome = phone.page.getByRole( "status" ).filter( { hasText: "The changes were discarded." } );
	await expect( outcome ).toBeVisible();
	await expect( outcome ).toBeFocused();
	await expect( panel() ).toHaveCount( 0 );
	await expect( list( phone.page, "Categories" ).getByText( "Unwanted", { exact: true } ) ).toHaveCount( 0 );
	await expect( list( phone.page, "Categories" ).getByText( "From phone", { exact: true } ) ).toBeVisible();
	expect( await savedLists() ).toEqual( [ "Categories:From phone" ] );
	await laptop.context.close();
	await phone.context.close();
} );

for ( const [ mode, baseURL ] of [
	[ "file", origin ],
	[ "PostgreSQL", postgresReviewOrigin ],
] ) {
	test( `discard asks again after a newer lookup edit during the server read (${ mode })`, async ( {
		browser,
	} ) => {
		test.skip(
			mode === "PostgreSQL" && !postgresReviewUrl,
			"Set TEST_POSTGRES_URL to a disposable database."
		);
		const { page, context } = await openLookups( browser, baseURL );
		const held              = Promise.withResolvers<void>();
		const release           = Promise.withResolvers<void>();
		try {
			await createList( page, "Categories" );
			await expect
				.poll( async () => {
					const response = await page.request.get( "/api/review" );
					return ( await response.json() ).review?.lookups.map( ( item: { name: string } ) => item.name );
				} )
				.toEqual( [ "Categories" ] );
			await refuseUploads( page );
			await addValues( page, "Categories", "Earlier edit" );
			const panel   = page.getByRole( "region", { name: "Review changes the server did not take" } );
			const discard = panel.getByRole( "button", { name: "Discard", exact: true } );
			const confirm = page
				.getByRole( "dialog", { name: "Discard these changes?" } )
				.getByRole( "button", { name: "Discard changes", exact: true } );
			await expect( discard ).toBeVisible();
			await page.route( "**/api/review", async ( route ) => {
				if ( route.request().method() !== "GET" ) {
					await route.fallback();
					return;
				}
				const response = await route.fetch();
				held.resolve();
				await release.promise;
				await route.fulfill( { response } );
			} );
			await discard.click();
			await confirm.click();
			await held.promise;
			await addValues( page, "Categories", "Newer edit" );
			release.resolve();
			await expect( panel.getByRole( "alert" ) ).toContainText(
				"Nothing was discarded. Review them and confirm again."
			);
			await expect( list( page, "Categories" ).getByText( "Newer edit", { exact: true } ) ).toBeVisible();

			// Model another tab writing before this page receives the storage event.
			const changedKey = await page.evaluate( () => {
				const scope = localStorage
					.getItem( "general-data-dashboard.workspace-scope.v1" )!
					.slice( "account:".length );
				const key   = `general-data-dashboard.review.v1@${ scope }`;
				const next  = JSON.parse( localStorage.getItem( key )! );
				next.revision++;
				next.lookups[ 0 ].values.push( "Unseen edit" );
				localStorage.setItem( key, JSON.stringify( next ) );
				return key;
			} );
			await discard.click();
			await confirm.click();
			await expect( panel.getByRole( "alert" ) ).toContainText( "Nothing was discarded" );
			await page.evaluate(
				( key ) => window.dispatchEvent( new StorageEvent( "storage", { key } ) ),
				changedKey
			);
			await expect( list( page, "Categories" ).getByText( "Unseen edit", { exact: true } ) ).toBeVisible();

			await discard.click();
			await confirm.click();
			await expect(
				page.getByRole( "status" ).filter( { hasText: "The changes were discarded." } )
			).toBeVisible();
			await expect( list( page, "Categories" ).getByText( "Newer edit", { exact: true } ) ).toHaveCount( 0 );
		} finally {
			release.resolve();
			await context.close();
		}
	} );
}

test( "a normal upload offers no Discard in another tab", async ( { browser } ) => {
	const { context, page } = await openLookups( browser );
	await createList( page, "Categories" );
	await expect.poll( savedLists ).toEqual( [ "Categories" ] );
	const other             = await context.newPage();
	await other.goto( "/" );
	await other.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( list( other, "Categories" ) ).toBeVisible();
	const gate              = Promise.withResolvers<void>();
	const held              = Promise.withResolvers<void>();
	await page.route( "**/api/review", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			held.resolve();
			await gate.promise;
		}
		await route.continue();
	} );
	try {
		await addValues( page, "Categories", "Food" );
		await held.promise;
		await expect( list( other, "Categories" ).getByText( "Food", { exact: true } ) ).toBeVisible();
		await expect(
			other.getByRole( "region", { name: "Review changes the server did not take" } )
		).toHaveCount( 0 );
	} finally {
		gate.resolve();
	}
	await expect.poll( savedLists ).toEqual( [ "Categories:Food" ] );
	await context.close();
} );

test( "quota before upload leaves changes downloadable and recoverable after reload", async ( { browser } ) => {
	const laptop   = await openLookups( browser );
	await createList( laptop.page, "Categories" );
	await expect.poll( savedLists ).toEqual( [ "Categories" ] );
	const { page } = await openLookups( browser );
	await expect( list( page, "Categories" ) ).toBeVisible();
	await page.evaluate( () => {
		const write               = Storage.prototype.setItem;
		Storage.prototype.setItem = function ( key, value ) {
			if ( key.includes( "review-refused" ) ) {
				throw new DOMException( "Full", "QuotaExceededError" );
			}
			write.call( this, key, value );
		};
	} );
	await addValues( page, "Categories", "Mine" );
	await expect( page.getByRole( "alert" ).first() ).toContainText( "prepare the upload" );
	const panel    = page.getByRole( "region", { name: "Review changes the server did not take" } );
	await expect( panel.getByRole( "button", { name: "Download" } ) ).toBeVisible();
	await addValues( laptop.page, "Categories", "Newer" );
	await expect.poll( savedLists ).toEqual( [ "Categories:Newer" ] );
	await page.reload();
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( panel.getByText( /Changes set aside/ ) ).toBeVisible();
	await expect( list( page, "Categories" ).getByText( "Newer", { exact: true } ) ).toBeVisible();
} );

test( "offline edits lose to newer server changes, and the device says so", async ( { browser } ) => {
	const laptop = await openLookups( browser );
	await createList( laptop.page, "Categories" );
	await expect.poll( savedLists ).toEqual( [ "Categories" ] );
	const phone  = await openLookups( browser );
	await expect( list( phone.page, "Categories" ) ).toBeVisible();

	await phone.context.setOffline( true );
	await addValues( phone.page, "Categories", "From phone" );
	await addValues( laptop.page, "Categories", "From laptop" );
	await expect.poll( savedLists ).toEqual( [ "Categories:From laptop" ] );

	await phone.context.setOffline( false );
	await expect( phone.page.getByRole( "alert" ).first() ).toContainText( "those changes were not kept" );
	await expect( list( phone.page, "Categories" ).getByText( "From laptop", { exact: true } ) ).toBeVisible();
	await expect( list( phone.page, "Categories" ).getByText( "From phone", { exact: true } ) ).toHaveCount( 0 );
	expect( await savedLists() ).toEqual( [ "Categories:From laptop" ] );
} );

test( "the review API refuses non-JSON writes and data without the review shape", async ( { request } ) => {
	await signInAs( request );
	const form    = await request.put( `${ origin }/api/review`, {
		headers: { "Content-Type": "text/plain" },
		data: "{}",
	} );
	expect( form.status() ).toBe( 415 );
	const invalid = await request.put( `${ origin }/api/review`, {
		data: { baseRevision: "", review: { version: 1 } },
	} );
	expect( invalid.status() ).toBe( 400 );
} );

test( "the local working copy stays editable while the opening upload is stalled", async ( { page } ) => {
	await signInAs( page.request );
	const { scope } = ( await ( await page.request.get( `${ origin }/api/session` ) ).json() ).user;
	await page.addInitScript( ( accountScope ) => {
		localStorage.setItem( "general-data-dashboard.workspace-scope.v1", `account:${ accountScope }` );
		localStorage.setItem(
			`general-data-dashboard.review.v1@${ accountScope }`,
			JSON.stringify( {
				version: 1,
				revision: 1,
				fields: [],
				lookups: [ { id: "lookup-cached", name: "Cached", values: [] } ],
				annotations: {},
				dismissals: {},
				recordStatuses: {},
			} )
		);
	}, scope );
	let release!: () => void;
	const gate      = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	await page.route( "**/api/review", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			await gate;
		}
		await route.continue();
	} );
	const uploading = page.waitForRequest(
		( request ) => request.url().endsWith( "/api/review" ) && request.method() === "PUT"
	);
	try {
		await page.goto( origin );
		await uploading;
		await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
		await addValues( page, "Cached", "Local edit" );
		await expect( list( page, "Cached" ).getByText( "Local edit", { exact: true } ) ).toBeVisible();
	} finally {
		release();
	}
	await expect.poll( savedLists ).toEqual( [ "Cached:Local edit" ] );
} );

test( "an unsuccessful first server check keeps the browser storage label", async ( { page } ) => {
	await signInAs( page.request );
	await page.route( "**/api/review", ( route ) => route.fulfill( { status: 503, body: "Unavailable" } ) );
	const checked = page.waitForResponse( ( response ) => response.url().endsWith( "/api/review" ) );
	await page.goto( origin );
	await checked;
	await expect( page.getByText( "Review edits save in this browser", { exact: true } ) ).toBeVisible();
} );

test( "a device missing a snapshot protects its list and clears confirmed hidden assignments on the server", async ( {
	browser,
	request,
} ) => {
	const lookup      = { id: "lookup-tags", name: "Tags", values: [ "Food", "Travel" ] };
	const field       = {
		id: "review-tag",
		label: "Snapshot tag",
		type: "lookup",
		lookupId: lookup.id,
		datasetId: "absent",
	};
	const annotations = {
		[ tupleKey( "absent", "r1", field.id ) ]: { status: "manual", value: optionIdFor( lookup.id, "Food" ) },
	};
	await signInAs( request );
	const response    = await request.put( origin + "/api/review", {
		data: {
			baseRevision: "",
			review: { ...emptyState(), lookups: [ lookup ], fields: [ field ], annotations },
		},
	} );
	expect( response.ok() ).toBe( true );
	const { page }    = await openLookups( browser );
	await page.getByRole( "button", { name: "Delete Tags", exact: true } ).click();
	const deletion    = page.getByRole( "dialog", { name: "Delete list", exact: true } );
	await expect( deletion ).toContainText( "Tags is used by Snapshot tag." );
	await expect( deletion.getByRole( "button", { name: "Delete list", exact: true } ) ).toHaveCount( 0 );
	await deletion.getByRole( "button", { name: "Close", exact: true } ).click();
	await page.getByRole( "button", { name: "Edit Tags", exact: true } ).click();
	const editor      = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await editor.getByRole( "button", { name: "Remove Food", exact: true } ).click();
	await editor.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( editor.getByRole( "alert" ) ).toContainText( "Food is set on 1 record" );
	await editor.getByRole( "button", { name: "Remove and save", exact: true } ).click();
	await expect
		.poll( async () => ( await ( await request.get( origin + "/api/review" ) ).json() ).review )
		.toMatchObject( { lookups: [ { values: [ "Travel" ] } ], fields: [ field ], annotations: {} } );
	const saved       = await ( await request.get( origin + "/api/review" ) ).json();
	expect( saved.review.annotations ).toEqual( {} );
} );
