import { expect, test } from "@playwright/test";
import { stockSnapshot } from "../support/importedSnapshots";
import { serverOrigin as origin, signInAs } from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

test( "same dataset id keeps device and account snapshots separate", async ( { browser } ) => {
	const context  = await browser.newContext( { baseURL: origin } );
	await signInAs( context.request, "editor" );
	const session  = await ( await context.request.get( `${ origin }/api/session` ) ).json();
	const scope    = session.user.scope as string;
	const id       = `scope-collision-${ Date.now() }`;
	const device   = stockSnapshot( id, 3 );
	const account  = stockSnapshot( id, 11 );
	const page     = await context.newPage();
	await page.goto( "/login" );
	await page.evaluate(
		async ( value ) => {
			await new Promise<void>( ( resolve, reject ) => {
				const open           = indexedDB.open( "general-data-dashboard.import-snapshots", 1 );
				open.onupgradeneeded = () =>
					open.result.createObjectStore( "snapshots", { keyPath: "datasetId" } );
				open.onerror         = () => reject( open.error );
				open.onsuccess       = () => {
					const database         = open.result;
					const transaction      = database.transaction( "snapshots", "readwrite" );
					const store            = transaction.objectStore( "snapshots" );
					store.put( { datasetId: value.id, snapshot: value.device } );
					store.put( {
						datasetId: [ "0123456789abcdef", value.id ],
						scope: "0123456789abcdef",
						workspaceRevision: "",
						snapshot: value.reserved,
					} );
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onerror    = () => reject( transaction.error );
				};
			} );
		},
		{ id, device, reserved: stockSnapshot( id, 22 ) }
	);
	const revision = "synthetic-revision";
	await page.route( "**/api/datasets", ( route ) =>
		route.fulfill( { json: { canWrite: false, datasets: [ { id, revision } ] } } )
	);
	await page.route( `**/api/datasets/${ id }`, ( route ) =>
		route.fulfill( { json: { revision, snapshot: account } } )
	);
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await addFromMenu( page, "Table" );
	const dialog   = page.getByRole( "dialog", { name: "Add table", exact: true } );
	await dialog.getByRole( "button", { name: /^Dataset:/ } ).click();
	await dialog.getByRole( "menuitemradio", { name: "Stock", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Add table", exact: true } ).click();
	const table    = page.getByRole( "region", { name: "Stock", exact: true } );
	await expect( table.getByTitle( "11", { exact: true } ) ).toBeVisible();
	const retained = () =>
		page.evaluate(
			async () =>
				new Promise<unknown[]>( ( resolve, reject ) => {
					const open     = indexedDB.open( "general-data-dashboard.import-snapshots", 1 );
					open.onerror   = () => reject( open.error );
					open.onsuccess = () => {
						const database    = open.result;
						const request     = database.transaction( "snapshots" ).objectStore( "snapshots" ).getAll();
						request.onsuccess = () => {
							database.close();
							resolve( request.result );
						};
						request.onerror   = () => reject( request.error );
					};
				} )
		);
	expect( await retained() ).toContainEqual( {
		datasetId: [ scope, id ],
		scope,
		snapshot: account,
		workspaceRevision: revision,
	} );
	await page.getByRole( "button", { name: "Sign out", exact: true } ).click();
	await page.getByRole( "button", { name: "Sign out and discard local workspace edits" } ).click();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toBeVisible();
	expect( await retained() ).toEqual( [
		{ datasetId: id, snapshot: device },
		{
			datasetId: [ "0123456789abcdef", id ],
			scope: "0123456789abcdef",
			workspaceRevision: "",
			snapshot: stockSnapshot( id, 22 ),
		},
	] );
	await context.close();
} );
