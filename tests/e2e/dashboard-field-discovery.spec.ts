import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { resetServerData, signInAs } from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

const FIXTURE = "http://127.0.0.1:3100/__test/";
const SHARED  = "http://127.0.0.1:3102";

async function connectLive( page: Page ) {
	await page.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
}

async function choose( page: Page, dialog: Locator, label: string, option: string ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

function processed( amount: string | null, extra: Record<string, unknown> = {} ) {
	return {
		state: "completed",
		kind: "transaction",
		amount,
		currency: "MYR",
		direction: "credit",
		merchant: "Example shop",
		...extra,
	};
}

async function addReceipt( page: Page, title: string, data: Record<string, unknown> ) {
	const response = await page.request.post( FIXTURE + "add", {
		data: { title, text: "Synthetic", appName: "Gate bank", packageName: "com.test.gate", ...data },
	} );
	expect( response.ok() ).toBe( true );
}

async function openTableSettings( live: Locator, page: Page ) {
	await live.getByRole( "button", { name: "Edit table", exact: true } ).click();
	return page.getByRole( "dialog", { name: "Edit table", exact: true } );
}

// Opens the first column's Field menu and returns the menu, for checking what the picker offers.
async function openColumnPicker( page: Page, settings: Locator ) {
	await settings.getByText( "Visible source fields", { exact: true } ).click();
	await settings.getByText( "Field", { exact: true } ).first().locator( ".." ).getByRole( "button" ).click();
	return page.getByRole( "menu", { name: "Field", exact: true } );
}

async function headers( live: Locator ) {
	return live.getByRole( "columnheader" ).allTextContents();
}

test.describe( "live source field discovery", () => {
	test.beforeEach( async ( { page } ) => {
		await page.request.post( FIXTURE + "reset" );
	} );
	test.afterEach( async ( { page } ) => {
		await page.request.post( FIXTURE + "reset" );
	} );

	test( "a new receiver field appears in the picker and its amount reaches a chart already showing", async ( {
		page,
	} ) => {
		test.setTimeout( 120_000 );
		await addReceipt( page, "Gate ten", { processed: processed( "10.00" ) } );
		await addReceipt( page, "Gate eighteen", { processed: processed( "18.90" ) } );
		await addReceipt( page, "Gate pending", {
			processed: {
				state: "pending",
				kind: null,
				amount: null,
				currency: null,
				direction: null,
				merchant: null,
			},
		} );
		await page.setViewportSize( { width: 1280, height: 900 } );
		await page.goto( "/" );
		await connectLive( page );
		const live = page.locator( '[data-dataset-id="notifications"]' );
		const row  = ( title: string ) => live.getByRole( "table" ).getByRole( "row" ).filter( { hasText: title } );
		await expect( row( "Gate ten" ) ).toBeVisible();
		await expect( row( "Gate pending" ).getByText( "Pending", { exact: true } ) ).toBeVisible();

		await addFromMenu( page, "Chart" );
		const chartDialog = page.getByRole( "dialog", { name: "Add chart", exact: true } );
		await choose( page, chartDialog, "Dataset", "Notifications (live)" );
		await choose( page, chartDialog, "X axis", "App" );
		await choose( page, chartDialog, "Y axis", "Amount (number)" );
		await chartDialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
		await expect( chartDialog ).toHaveCount( 0 );
		const bank        = page.locator( "[data-chart-id]" ).locator( '[data-chart-key="value:Gate bank"]' );
		await expect( bank ).toHaveAttribute( "data-chart-value", "28.9" );

		const before = await headers( live );
		await addReceipt( page, "Gate reference", { processed: processed( "5.00", { reference: "00123" } ) } );
		await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
		await expect( row( "Gate reference" ) ).toBeVisible();
		// A chart reads its records on its own reload control, not with the table's refresh.
		await expect( bank ).toHaveAttribute( "data-chart-value", "28.9" );
		await page.locator( "[data-chart-id] [data-chart-reload]" ).click();
		await expect( bank ).toHaveAttribute( "data-chart-value", "33.9" );
		expect( await headers( live ) ).toEqual( before );

		const settings = await openTableSettings( live, page );
		const menu     = await openColumnPicker( page, settings );
		await expect( menu.getByRole( "menuitemradio", { name: "Reference", exact: true } ) ).toHaveCount( 1 );
		await menu.getByRole( "menuitemradio", { name: "Reference", exact: true } ).click();
		await settings.getByRole( "button", { name: "Done", exact: true } ).click();
		await expect( live.getByRole( "columnheader", { name: "Reference", exact: true } ) ).toBeVisible();
		await expect( row( "Gate reference" ) ).toContainText( "00123" );
	} );

	test( "a Number field parses a message that arrived as a discovered field", async ( { page } ) => {
		test.setTimeout( 120_000 );
		await addReceipt( page, "Parser body", {
			extra: { body: "Paid RM 18.90" },
			processed: processed( null, { direction: "debit" } ),
		} );
		await page.setViewportSize( { width: 1280, height: 900 } );
		await page.goto( "/" );
		await connectLive( page );
		const live = page.locator( '[data-dataset-id="notifications"]' );
		const row  = live.getByRole( "table" ).getByRole( "row" ).filter( { hasText: "Parser body" } );
		await expect( row ).toBeVisible();

		await live.getByRole( "button", { name: "Add field", exact: true } ).click();
		const addDialog = page.getByRole( "dialog", { name: "Add field", exact: true } );
		await addDialog.getByLabel( "Field name", { exact: true } ).fill( "Spend" );
		await choose( page, addDialog, "Field type", "Number" );
		await addDialog.getByLabel( "Allow parser", { exact: true } ).check();
		await choose( page, addDialog, "Read number from", "Body" );
		await addDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
		await expect( addDialog ).toHaveCount( 0 );
		const spend     = row.getByRole( "spinbutton", { name: /^Spend for / } );
		await expect( spend ).toHaveValue( "18.9" );

		const settings = await openTableSettings( live, page );
		await settings.getByRole( "button", { name: "Edit Spend" } ).click();
		const editor   = page.getByRole( "dialog", { name: "Edit field", exact: true } );
		await editor.getByLabel( "Make negative when", { exact: true } ).check();
		await choose( page, editor, "Condition 1 field", "Direction" );
		await editor.getByLabel( "Condition 1 text", { exact: true } ).fill( "debit" );
		await editor.getByRole( "button", { name: "Save field", exact: true } ).click();
		await expect( editor ).toHaveCount( 0 );
		await settings.getByRole( "button", { name: "Done", exact: true } ).click();
		await expect( spend ).toHaveValue( "-18.9" );
	} );

	test( "the connection dialog lists the fields discovered from the source", async ( { page } ) => {
		await addReceipt( page, "Listed", { processed: processed( "1.00", { reference: "00123" } ) } );
		await page.setViewportSize( { width: 1280, height: 900 } );
		await page.goto( "/" );
		const live   = page.locator( '[data-dataset-id="notifications"]' );
		await live.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
		const dialog = page.getByRole( "dialog", { name: "Live connection", exact: true } );
		await dialog.getByText( /^Fields from this source/ ).click();
		await expect(
			dialog.getByText( "New fields appear here after the first read that contains them." )
		).toBeVisible();
		await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();

		await connectLive( page );
		await expect( live.getByRole( "table" ).getByRole( "row" ).filter( { hasText: "Listed" } ) ).toBeVisible();
		await page.reload();
		await live.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
		const reopened = page.getByRole( "dialog", { name: "Live connection", exact: true } );
		await reopened.getByText( /^Fields from this source/ ).click();
		const item     = reopened.getByRole( "listitem" ).filter( { hasText: "Reference" } );
		await expect( item ).toHaveCount( 1 );
		await expect( item ).toContainText( "processed › reference" );
		await expect( item ).toContainText( "Text" );
		await expect( reopened.getByText( "Labels and types are set automatically." ) ).toBeVisible();
	} );
} );

async function openShared( browser: Browser ) {
	const context = await browser.newContext( { baseURL: SHARED } );
	await signInAs( context.request );
	const page    = await context.newPage();
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await connectLive( page );
	return page;
}

test( "discovered fields are shared through the server and hold no record values or tokens", async ( {
	browser,
	request,
} ) => {
	test.setTimeout( 120_000 );
	await resetServerData();
	await signInAs( request );
	await request.post( FIXTURE + "reset" );
	try {
		const first = await openShared( browser );
		await addReceipt( first, "Shared reference", { processed: processed( "2.00", { reference: "00123" } ) } );
		const live  = first.locator( '[data-dataset-id="notifications"]' );
		await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
		await expect(
			live.getByRole( "table" ).getByRole( "row" ).filter( { hasText: "Shared reference" } )
		).toBeVisible();
		const menu  = await openColumnPicker( first, await openTableSettings( live, first ) );
		await expect( menu.getByRole( "menuitemradio", { name: "Reference", exact: true } ) ).toHaveCount( 1 );

		await expect
			.poll( async () =>
				( await ( await request.get( `${ SHARED }/api/source-fields` ) ).text() ).includes(
					"@processed/reference"
				)
			)
			.toBe( true );
		const stored = await ( await request.get( `${ SHARED }/api/source-fields` ) ).text();
		expect( stored ).not.toContain( "00123" );
		expect( stored ).not.toContain( "browser-test" );

		// A fresh browser whose first page lacks the field still offers it.
		await request.post( FIXTURE + "reset" );
		const second     = await openShared( browser );
		const secondLive = second.locator( '[data-dataset-id="notifications"]' );
		await expect( secondLive.getByRole( "table" ).getByRole( "row" ).nth( 1 ) ).toBeVisible();
		const secondMenu = await openColumnPicker( second, await openTableSettings( secondLive, second ) );
		await expect( secondMenu.getByRole( "menuitemradio", { name: "Reference", exact: true } ) ).toHaveCount(
			1
		);
	} finally {
		await request.post( FIXTURE + "reset" );
	}
} );

test( "mapping recovery reopens a hidden saved table without a page reload", async ( { page } ) => {
	const field  = { id: "@body", path: [ "body" ], label: "Body", type: "text" };
	let online   = false;
	await page.route( "**/api/source-fields", ( route ) =>
		online
			? route.fulfill( {
					json: {
						enabled: true,
						mappings: { version: 1, datasets: { notifications: { fields: [ field ] } } },
					},
				} )
			: route.fulfill( { status: 503 } )
	);
	const table  = {
		kind: "table",
		id: "table-live",
		title: "Saved messages",
		datasetId: "notifications",
		span: "full",
		visibleRows: 5,
		refreshSeconds: 30,
		fields: [ { fieldId: field.id, label: field.label, width: 200 } ],
		filters: [],
	};
	const config = {
		version: 1,
		activeViewId: "view-overview",
		views: [ { id: "view-overview", name: "Saved messages", items: [ table ] } ],
	};
	await page.route( "**/api/views", ( route ) =>
		route.fulfill( { json: { enabled: true, revision: "r1", config } } )
	);
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Overview 3 tables", exact: true } ) ).toBeVisible();
	online       = true;
	await page.evaluate( () => window.dispatchEvent( new Event( "online" ) ) );
	await expect( page.getByRole( "button", { name: "Saved messages 1 table", exact: true } ) ).toBeVisible();
} );

test( "two local tabs retain disjoint fields after both reload", async ( { context, page } ) => {
	const second = await context.newPage();
	async function prepare( tab: Page, key: string ) {
		await tab.route( "**/api/notifications?*", ( route ) =>
			route.fulfill( {
				json: {
					items: [ { receiptId: "11111111-1111-1111-1111-111111111111", [ key ]: "observed" } ],
					nextCursor: null,
				},
			} )
		);
		await tab.goto( "/" );
		await expect(
			tab.getByRole( "button", { name: "Connect live source", exact: true } ).first()
		).toBeEnabled();
	}
	await Promise.all( [ prepare( page, "firstOnly" ), prepare( second, "secondOnly" ) ] );
	await Promise.all( [ connectLive( page ), connectLive( second ) ] );
	for ( const tab of [ page, second ] ) {
		const live = tab.locator( '[data-dataset-id="notifications"]' );
		await expect( live.getByRole( "table" ).getByRole( "row" ).nth( 1 ) ).toBeVisible();
	}
	for ( const tab of [ page, second ] ) {
		await tab.reload();
		await tab.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
		const dialog = tab.getByRole( "dialog", { name: "Live connection", exact: true } );
		await dialog.getByText( /^Fields from this source/ ).click();
		await expect( dialog.getByText( "First only", { exact: true } ) ).toBeVisible();
		await expect( dialog.getByText( "Second only", { exact: true } ) ).toBeVisible();
	}
} );
