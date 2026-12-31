import { expect, test, type Browser, type Page } from "@playwright/test";
import type { TestRole } from "../support/accounts";
import { datasetHeaders, resetServerData, serverOrigin as origin, signInAs } from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

function jsonFile( name: string, rows: Record<string, string | number>[] ) {
	return { name: `${ name }.json`, mimeType: "application/json", buffer: Buffer.from( JSON.stringify( rows ) ) };
}

const original = jsonFile( "inventory", [
	{ code: "001", item: "Batteries", stock: 3 },
	{ code: "002", item: "Tape", stock: 7 },
] );
const updated  = jsonFile( "inventory", [
	{ code: "001", item: "Updated batteries", stock: 9 },
	{ code: "002", item: "Tape", stock: 7 },
] );

async function openDashboard( browser: Browser, role: TestRole ) {
	const context = await browser.newContext( { baseURL: origin } );
	await signInAs( context.request, role );
	const page    = await context.newPage();
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	return { context, page };
}

function inventory( page: Page ) {
	return page.getByRole( "region", { name: "inventory", exact: true } );
}

async function addTableDialog( page: Page ) {
	await addFromMenu( page, "Table" );
	return page.getByRole( "dialog", { name: "Add table", exact: true } );
}

async function importInventory( page: Page, file = original ) {
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	const dialog = await addTableDialog( page );
	await dialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( file );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	await expect( inventory( page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
}

/** Opens the replacement review for the inventory dataset with `file`, ready to confirm. */
async function reviewReplacement( page: Page, file = updated ) {
	const dialog   = await addTableDialog( page );
	const selector = dialog.getByRole( "button", { name: /^Dataset:/ } );
	if ( ( await selector.getAttribute( "aria-label" ) ) !== "Dataset: inventory" ) {
		await selector.click();
		await dialog.getByRole( "menuitemradio", { name: "inventory", exact: true } ).click();
	}
	await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await dialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( file );
	await dialog.getByRole( "button", { name: "Review replacement", exact: true } ).click();
	await expect( dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ) ).toBeEnabled();
	return dialog;
}

async function workspaceDatasetIds( page: Page ) {
	const response = await page.request.get( `${ origin }/api/datasets`, {
		headers: await datasetHeaders( page.request ),
	} );
	const body     = ( await response.json() ) as { datasets?: { id: string }[] };
	return ( body.datasets ?? [] ).map( ( item ) => item.id );
}

// Stands in for switching back to this device's tab or window.
async function returnTo( page: Page ) {
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
}

async function saveViewToServer( page: Page ) {
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page
			.getByRole( "status" )
			.filter( { hasText: "Saved. Other devices get it the next time they open the dashboard." } )
	).toBeVisible();
}

test.beforeEach( async () => {
	await resetServerData();
} );

test( "a lost create response never authorizes overwriting a later replacement", async ( { browser } ) => {
	const { page, context }              = await openDashboard( browser, "owner" );
	const lost                           = page.waitForEvent(
		"requestfailed",
		( request ) => request.method() === "PUT" && request.url().includes( "/api/datasets/" )
	);
	await page.route(
		"**/api/datasets/*",
		async ( route ) => {
			await route.fetch();
			await route.abort();
		},
		{ times: 1 }
	);
	await importInventory( page );
	await lost;
	const [ id ]                         = await workspaceDatasetIds( page );
	const url                            = `${ origin }/api/datasets/${ id }`;
	const headers                        = await datasetHeaders( page.request );
	const { revision, snapshot }         = await ( await page.request.get( url, { headers } ) ).json();
	snapshot.records[ 0 ].import_field_2 = "Newer batteries";
	expect(
		( await page.request.put( url, { headers, data: { baseRevision: revision, snapshot } } ) ).ok()
	).toBeTruthy();
	await returnTo( page );
	await expect( inventory( page ).getByTitle( "Newer batteries", { exact: true } ) ).toBeVisible();
	expect( ( await ( await page.request.get( url, { headers } ) ).json() ).snapshot ).toEqual( snapshot );
	await context.close();
} );

test( "a replacement during the first upload cannot report a local save as a workspace save", async ( {
	browser,
} ) => {
	const { page, context } = await openDashboard( browser, "owner" );
	let release!: () => void;
	const pending           = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	await page.route(
		"**/api/datasets/*",
		async ( route ) => {
			const response = await route.fetch();
			await pending;
			await route.fulfill( { response } );
		},
		{ times: 1 }
	);
	try {
		await importInventory( page );
		await expect.poll( () => workspaceDatasetIds( page ) ).toHaveLength( 1 );
		const dialog = await reviewReplacement( page );
		await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
		await expect( dialog.getByRole( "alert" ) ).toContainText( "This snapshot changed" );
		await expect( inventory( page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	} finally {
		release();
		await context.close();
	}
} );

test( "a returning tab refreshes from shared storage without rebasing an open replacement", async ( {
	browser,
} ) => {
	const { page, context } = await openDashboard( browser, "owner" );
	await importInventory( page );
	await expect.poll( () => workspaceDatasetIds( page ) ).toHaveLength( 1 );
	await saveViewToServer( page );
	const other             = await context.newPage();
	await other.goto( "/" );
	await expect( inventory( other ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	const stale             = await reviewReplacement( other, original );
	await page.bringToFront();
	const dialog            = await reviewReplacement( page );
	await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await expect( dialog.getByText( "Snapshot replaced in the workspace." ) ).toBeVisible();
	await other.bringToFront();
	await returnTo( other );
	await expect( inventory( other ).getByTitle( "Updated batteries", { exact: true } ) ).toBeVisible();
	await stale.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await expect( stale.getByRole( "alert" ) ).toContainText( "This snapshot changed" );
	await context.close();
} );

test( "an owner's import opens on another device, and a replacement there reaches the first", async ( {
	browser,
} ) => {
	const laptop    = await openDashboard( browser, "owner" );
	const dialog    = await addTableDialog( laptop.page );
	await expect( dialog ).toContainText( "is saved to the workspace, so it opens on your other devices" );
	await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await importInventory( laptop.page );
	const datasetId = await inventory( laptop.page ).getAttribute( "data-dataset-id" );
	await expect.poll( () => workspaceDatasetIds( laptop.page ) ).toEqual( [ datasetId ] );
	await saveViewToServer( laptop.page );

	const phone = await openDashboard( browser, "owner" );
	await expect( inventory( phone.page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	const stale = await reviewReplacement(
		phone.page,
		jsonFile( "inventory", [ { code: "001", item: "Stale", stock: 1 } ] )
	);

	await laptop.page.bringToFront();
	const replace = await reviewReplacement( laptop.page );
	await replace.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await expect(
		replace.getByRole( "status" ).filter( { hasText: "Snapshot replaced in the workspace." } )
	).toBeVisible();
	await replace.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( inventory( laptop.page ).getByTitle( "Updated batteries", { exact: true } ) ).toBeVisible();

	// The phone still holds the first revision, so the workspace refuses its replacement.
	await phone.page.bringToFront();
	const refused = phone.page.waitForResponse(
		( response ) => response.request().method() === "PUT" && response.url().includes( "/api/datasets/" )
	);
	await stale.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	expect( ( await refused ).status() ).toBe( 409 );
	await expect( stale.getByRole( "alert" ) ).toContainText(
		"This snapshot changed in another tab or on another device."
	);
	await stale.getByRole( "button", { name: "Cancel replacement", exact: true } ).click();
	await stale.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await returnTo( phone.page );
	await expect( inventory( phone.page ).getByTitle( "Updated batteries", { exact: true } ) ).toBeVisible();
	await expect( inventory( phone.page ).getByTitle( "Stale", { exact: true } ) ).toHaveCount( 0 );
	expect( await workspaceDatasetIds( phone.page ) ).toEqual( [ datasetId ] );

	await laptop.context.close();
	await phone.context.close();
} );

test( "a viewer opens workspace datasets but cannot replace them", async ( { browser } ) => {
	const owner = await openDashboard( browser, "owner" );
	await importInventory( owner.page );
	await expect.poll( () => workspaceDatasetIds( owner.page ) ).toHaveLength( 1 );
	await saveViewToServer( owner.page );

	const viewer = await openDashboard( browser, "viewer" );
	await expect( inventory( viewer.page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	const dialog = await reviewReplacement( viewer.page );
	await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	await expect( dialog.getByRole( "alert" ) ).toContainText(
		"Only the workspace owner can replace this dataset."
	);
	await expect( inventory( viewer.page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();

	await owner.context.close();
	await viewer.context.close();
} );

test( "an editor's import stays the editor's when the owner signs in there", async ( { browser } ) => {
	const { context, page } = await openDashboard( browser, "editor" );
	const uploads: string[] = [];
	page.on( "request", ( request ) => {
		if ( request.method() === "PUT" && request.url().includes( "/api/datasets/" ) ) {
			uploads.push( request.url() );
		}
	} );
	const listed            = page.waitForResponse(
		( response ) => response.url().endsWith( "/api/datasets" ) && response.request().method() === "GET"
	);
	await importInventory( page );
	await listed;
	expect( uploads ).toEqual( [] );
	expect( await workspaceDatasetIds( page ) ).toEqual( [] );

	await signInAs( context.request, "owner" );
	const synced    = page.waitForResponse(
		( response ) => response.url().endsWith( "/api/datasets" ) && response.request().method() === "GET"
	);
	await page.goto( "/" );
	await synced;
	await expect( page.getByText( /· Owner/ ) ).toBeVisible();
	// The owner's own import is the only one that uploads, after everything older had its turn.
	await importInventory( page );
	const datasetId = await inventory( page ).getAttribute( "data-dataset-id" );
	await expect.poll( () => workspaceDatasetIds( page ) ).toEqual( [ datasetId ] );
	expect( uploads ).toHaveLength( 1 );
	await context.close();
} );

test( "an interrupted account switch refuses the previous account's dataset sync", async ( { browser } ) => {
	const { page, context } = await openDashboard( browser, "editor" );
	try {
		await importInventory( page );
		const editorHeaders     = await datasetHeaders( page.request );
		// A successful sign-in sets the cookie before the sign-in page records the account scope.
		await page.route( "**/api/session", ( route ) => route.abort() );
		await signInAs( context.request, "owner" );
		const uploads: string[] = [];
		page.on( "request", ( request ) => {
			if ( request.method() === "PUT" && request.url().includes( "/api/datasets/" ) ) {
				uploads.push( request.url() );
			}
		} );
		const synced            = page.waitForResponse(
			( response ) => response.url() === `${ origin }/api/datasets` && response.status() === 403
		);
		await page.evaluate( () => window.dispatchEvent( new Event( "online" ) ) );
		const refused           = await synced;
		expect( await refused.request().headerValue( "X-Workspace-Scope" ) ).toBe(
			editorHeaders[ "X-Workspace-Scope" ]
		);
		expect( refused.status() ).toBe( 403 );
		expect( await workspaceDatasetIds( page ) ).toEqual( [] );
		expect( uploads ).toEqual( [] );
		await expect( inventory( page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
	} finally {
		await context.close();
	}
} );

test( "a file chosen while upload availability is unknown stays account-only after reconnecting", async ( {
	browser,
} ) => {
	const context = await browser.newContext( { baseURL: origin } );
	try {
		await signInAs( context.request, "owner" );
		const page    = await context.newPage();
		await page.route( "**/api/datasets", ( route ) => route.abort() );
		await page.goto( "/" );
		const dialog  = await addTableDialog( page );
		const unknown = "Workspace upload availability could not be checked";
		await expect( dialog ).toContainText( unknown );
		await dialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( original );
		await expect( dialog.getByText( "Preview (2 rows)" ) ).toBeVisible();

		await page.unroute( "**/api/datasets" );
		const listed = page.waitForResponse( ( response ) => response.url() === `${ origin }/api/datasets` );
		await page.evaluate( () => window.dispatchEvent( new Event( "online" ) ) );
		expect( ( await ( await listed ).json() ).canWrite ).toBe( true );
		await expect( dialog ).toContainText( unknown );
		await dialog.getByRole( "button", { name: "Import and add table", exact: true } ).click();
		await expect( inventory( page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
		await saveViewToServer( page );
		await page.reload();
		await expect( inventory( page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
		const next   = await addTableDialog( page );
		await expect( next ).toContainText( "Everyone in this workspace can open it" );
		expect( await workspaceDatasetIds( page ) ).toEqual( [] );
	} finally {
		await context.close();
	}
} );

test( "an unconfirmed import from before sharing approval stays local", async ( { browser } ) => {
	const { page, context } = await openDashboard( browser, "owner" );
	try {
		await page.route( "**/api/datasets/*", ( route ) => route.abort() );
		const tried                          = page.waitForEvent( "requestfailed", ( request ) => request.method() === "PUT" );
		await importInventory( page );
		await tried;
		await saveViewToServer( page );
		// An older browser persisted a reserved create without recording approval.
		const datasetId                      = await inventory( page ).getAttribute( "data-dataset-id" );
		const { "X-Workspace-Scope": scope } = await datasetHeaders( page.request );
		await page.evaluate(
			( { scope, datasetId } ) =>
				new Promise<void>( ( resolve, reject ) => {
					const open     = indexedDB.open( "general-data-dashboard.import-snapshots", 1 );
					open.onerror   = () => reject( open.error );
					open.onsuccess = () => {
						const db       = open.result;
						const tx       = db.transaction( "snapshots", "readwrite" );
						const store    = tx.objectStore( "snapshots" );
						const read     = store.get( [ scope, datasetId! ] );
						read.onsuccess = () => {
							if ( !read.result || read.result.workspaceRevision !== "" ) {
								tx.abort();
								return;
							}
							const entry = read.result;
							delete entry.uploadApproved;
							store.put( entry );
						};
						tx.oncomplete  = () => {
							db.close();
							resolve();
						};
						tx.onabort     = () => {
							db.close();
							reject( tx.error ?? new Error( "No reserved import" ) );
						};
					};
				} ),
			{ scope, datasetId }
		);

		await page.unroute( "**/api/datasets/*" );
		await page.reload();
		await expect( inventory( page ).getByTitle( "Batteries", { exact: true } ) ).toBeVisible();
		// The capability is shown after sync has reconciled the reservation.
		const importDialog = await addTableDialog( page );
		await expect( importDialog ).toContainText( "Everyone in this workspace can open it" );
		await importDialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
		const dialog       = await reviewReplacement( page );
		await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
		await expect( dialog.getByText( "Snapshot replaced in this browser." ) ).toBeVisible();
		expect( await workspaceDatasetIds( page ) ).toEqual( [] );
	} finally {
		await context.close();
	}
} );

test( "an owner's import made offline uploads when the browser is back online", async ( { browser } ) => {
	const { context, page } = await openDashboard( browser, "owner" );
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await context.setOffline( true );
	await importInventory( page );
	expect( await workspaceDatasetIds( page ) ).toEqual( [] );
	const dialog            = await reviewReplacement( page );
	await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
	const notice            = dialog.getByText( "Snapshot replaced in this browser." );
	for ( const width of [ 1280, 390 ] ) {
		await page.setViewportSize( { width, height: 850 } );
		await expect( notice ).toBeVisible();
		expect( await notice.evaluate( ( element ) => element.getBoundingClientRect().right ) ).toBeLessThanOrEqual(
			width
		);
	}
	await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await context.setOffline( false );
	const datasetId         = await inventory( page ).getAttribute( "data-dataset-id" );
	await expect.poll( () => workspaceDatasetIds( page ) ).toEqual( [ datasetId ] );
	await context.close();
} );

test( "a rejected offline cache write does not turn a committed replacement into a failure", async ( {
	browser,
} ) => {
	const { page, context } = await openDashboard( browser, "owner" );
	try {
		await importInventory( page );
		await expect.poll( async () => ( await workspaceDatasetIds( page ) ).length ).toBe( 1 );
		const dialog = await reviewReplacement( page );
		await page.evaluate( () => {
			const put                    = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function ( value, key ) {
				if ( this.name === "snapshots" ) {
					IDBObjectStore.prototype.put = put;
					throw new DOMException( "Simulated quota", "QuotaExceededError" );
				}
				return put.call( this, value, key );
			};
		} );
		await dialog.getByRole( "button", { name: "Replace snapshot", exact: true } ).click();
		await expect(
			dialog.getByRole( "status" ).filter( { hasText: "could not update its offline copy" } )
		).toBeVisible();
		await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect( inventory( page ).getByTitle( "Updated batteries", { exact: true } ) ).toBeVisible();
	} finally {
		await context.close();
	}
} );
