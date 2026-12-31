import { expect, test, type Locator, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";
import { addFromMenu } from "../support/addMenu";

async function choose( page: Page, scope: Locator, label: string, option: string ) {
	await scope.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function chooseZone( page: Page, zone: string ) {
	await page.getByRole( "button", { name: "Time zone", exact: true } ).click();
	await page.getByRole( "combobox", { name: "Search time zone" } ).fill( zone );
	await page.getByRole( "option", { name: zone, exact: true } ).click();
	await expect( page.getByRole( "listbox" ) ).toHaveCount( 0 );
}

async function addReceipts( page: Page ) {
	await page.goto( "/" );
	await addFromMenu( page, "Table" );
	const importer = page.getByRole( "dialog" );
	await importer.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( {
		name: "Receipts.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( [
				{ merchant: "A", seen: "2026-11-30T19:00:00Z" },
				{ merchant: "B", seen: "2026-12-01T03:00:00Z" },
			] )
		),
	} );
	await choose( page, importer, "Type for seen", "Date" );
	await importer.getByRole( "button", { name: "Import and add table", exact: true } ).click();
	await dialogsClosed( page );
	return page.getByRole( "region", { name: "Receipts", exact: true } );
}

test( "date imports show a field error for impossible timestamp dates", async ( { page } ) => {
	await page.goto( "/" );
	await addFromMenu( page, "Table" );
	const importer = page.getByRole( "dialog" );
	await importer
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "Invalid dates.json",
			mimeType: "application/json",
			buffer: Buffer.from( JSON.stringify( [ { seen: "2026-02-30T01:00:00Z" } ] ) ),
		} );
	await choose( page, importer, "Type for seen", "Date" );
	await importer.getByRole( "button", { name: "Import and add table", exact: true } ).click();
	await expect( importer.getByRole( "alert" ) ).toHaveText(
		"The value in seen does not match the selected type."
	);
	await expect( page.getByRole( "region", { name: "Invalid dates", exact: true } ) ).toHaveCount( 0 );
} );

test( "an open chart and table follow the workspace zone", async ( { page } ) => {
	const table  = await addReceipts( page );
	const dialog = page.getByRole( "dialog" );
	await addFromMenu( page, "Chart" );
	await choose( page, dialog, "Dataset", "Receipts" );
	await choose( page, dialog, "X axis", "seen" );
	await choose( page, dialog, "Y axis", "Count records" );
	await expect( dialog.locator( "[data-chart-key]" ) ).toHaveCount( 1 );
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await dialogsClosed( page );
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Add pre-filter" } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "December" );
	await choose( page, dialog, "Condition 1 field", "seen" );
	await choose( page, dialog, "Condition 1 operator", "After" );
	await dialog.locator( "input[type=date]" ).fill( "2026-11-30" );
	await dialog.getByRole( "button", { name: "Save pre-filter" } ).click();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	const tab    = table.getByRole( "button", { name: /^December/ } );
	await expect( tab ).toHaveText( /December\s*2$/ );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await chooseZone( page, "UTC" );
	await page.keyboard.press( "Escape" );
	await dialogsClosed( page );
	await expect( tab ).toHaveText( /December\s*1$/ );
	await expect( table.locator( "tbody" ) ).toContainText( "11/30/2026" );
	const chart  = page.locator( "[data-chart-id]" );
	await expect( chart.locator( "[data-chart-key]" ) ).toHaveCount( 2 );
	await chart.getByRole( "button", { name: /^Expand / } ).click();
	await dialog.locator( "[data-chart-key]" ).first().press( "Enter" );
	await expect( dialog.locator( "[data-chart-records] tbody tr" ) ).toHaveCount( 1 );
	await page.keyboard.press( "Escape" );
	await chart.getByRole( "button", { name: "Edit chart" } ).click();
	await expect( dialog.locator( "[data-chart-key]" ) ).toHaveCount( 2 );
	await page.keyboard.press( "Escape" );
	await page.reload();
	await expect( tab ).toHaveText( /December\s*1$/ );
	await page.setViewportSize( { width: 375, height: 800 } );
	await expect(
		table
			.getByText( /11\/30\/2026/ )
			.filter( { visible: true } )
			.first()
	).toBeVisible();
} );

test( "invalid zone remains untouched until a choice, even without enumeration", async ( { page } ) => {
	const key = "general-data-dashboard.time-zone.v1";
	await page.addInitScript( ( key ) => {
		Object.defineProperty( Intl, "supportedValuesOf", { value: undefined } );
		localStorage.setItem( key, "No/Such" );
	}, key );
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	await expect( page.getByText( /Saved time zone unavailable/ ) ).toBeVisible();
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), key ) ).toBe( "No/Such" );
	await chooseZone( page, "UTC" );
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), key ) ).toBe( "UTC" );
} );

test( "the time zone list is searchable by keyboard inside the settings dialog", async ( { page } ) => {
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	const dialog  = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	const trigger = dialog.getByRole( "button", { name: "Time zone", exact: true } );
	const search  = page.getByRole( "combobox", { name: "Search time zone" } );
	await trigger.click();
	await expect( search ).toBeFocused();
	await page.keyboard.type( "sao paulo" );
	await page.keyboard.press( "Enter" );
	await expect( trigger ).toHaveText( "America/Sao Paulo" );
	await expect( dialog ).toBeVisible();
	await trigger.click();
	await expect( search ).toHaveValue( "" );
	// The chosen zone leads, the arrows move the highlight, and a hovered row takes it over.
	const zones   = page.getByRole( "option" );
	await expect( zones.first() ).toHaveText( "America/Sao Paulo" );
	await expect( zones.first() ).toHaveAttribute( "aria-selected", "true" );
	await page.keyboard.press( "ArrowDown" );
	await expect( search ).toHaveAttribute( "aria-activedescendant", ( await zones.nth( 1 ).getAttribute( "id" ) )! );
	await zones.nth( 3 ).hover();
	await expect( page.locator( "[role=option][data-highlighted]" ) ).toHaveCount( 1 );
	await expect( zones.nth( 3 ) ).toHaveAttribute( "data-highlighted", "" );
	await expect( search ).toBeFocused();
	await page.keyboard.type( "nowhere" );
	await expect( page.getByText( "No matches for “nowhere”." ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( page.getByRole( "listbox" ) ).toHaveCount( 0 );
	await expect( dialog ).toBeVisible();
} );

test( "relative table and chart roll over together without editing the view", async ( { page } ) => {
	test.setTimeout( 90000 );
	await page.clock.install( { time: new Date( "2026-12-29T15:55:00Z" ) } );
	const table  = await addReceipts( page );
	const dialog = page.getByRole( "dialog" );
	await addFromMenu( page, "Chart" );
	await choose( page, dialog, "Dataset", "Receipts" );
	await choose( page, dialog, "X axis", "seen" );
	await choose( page, dialog, "Y axis", "Count records" );
	await dialog.getByRole( "button", { name: "Add filter", exact: true } ).click();
	await choose( page, dialog, "Filter 1 field", "seen" );
	const days   = dialog.getByRole( "spinbutton", { name: /Days/ } );
	await expect( days ).toHaveValue( "30" );
	await page.setViewportSize( { width: 375, height: 800 } );
	await expect( dialog.getByRole( "button", { name: "90 days", exact: true } ) ).toBeVisible();
	expect( await dialog.evaluate( ( el ) => el.scrollWidth <= el.clientWidth ) ).toBeTruthy();
	await page.setViewportSize( { width: 1280, height: 900 } );
	await expect( dialog.getByText( /30 Nov 2026.*29 Dec 2026/ ) ).toBeVisible();
	await days.fill( "3651" );
	await expect( dialog.getByRole( "button", { name: "Add to view" } ) ).toBeDisabled();
	await dialog.getByRole( "button", { name: "7 days", exact: true } ).click();
	await expect( days ).toHaveValue( "7" );
	const week   = dialog.getByRole( "button", { name: "7 days", exact: true } );
	await expect( week ).toHaveAttribute( "aria-pressed", "true" );
	await expect( dialog.getByRole( "button", { name: "30 days", exact: true } ) ).toHaveAttribute(
		"aria-pressed",
		"false"
	);
	const input  = await days.boundingBox();
	const button = await week.boundingBox();
	expect( button!.y ).toBeCloseTo( input!.y, 0 );
	expect( button!.x ).toBeGreaterThan( input!.x + input!.width );
	await dialog.getByRole( "button", { name: "30 days", exact: true } ).click();
	await expect( dialog.getByText( "2 records match" ) ).toBeVisible();
	await dialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await dialogsClosed( page );
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Add pre-filter" } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "Recent" );
	await choose( page, dialog, "Condition 1 field", "seen" );
	await expect( days ).toHaveValue( "30" );
	await dialog.getByRole( "button", { name: "Save pre-filter" } ).click();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	const tab    = table.getByRole( "button", { name: /^Recent/ } );
	await expect( tab ).toHaveText( /Recent\s*2$/ );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();
	const chart  = page.locator( "[data-chart-id]" );
	await page.clock.fastForward( "00:06:00" );
	await expect( tab ).toHaveText( /Recent\s*2$/ );
	await page.clock.fastForward( "24:00:00" );
	await expect( tab ).toHaveText( /Recent\s*0$/ );
	await expect( chart.getByText( "0 records match" ) ).toBeVisible();
	await expect( page.getByText( "Unsaved changes" ) ).toHaveCount( 0 );
	await page.reload();
	await expect( tab ).toHaveText( /Recent\s*0$/ );
} );

async function previousMonth( page: Page ) {
	await page.route( "**/api/sources", ( route ) =>
		route.fulfill( { json: { sources: [], receivedOrder: [ "configured-notification-receiver" ] } } )
	);
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.clock.install( { time: new Date( "2026-09-29T00:00:00Z" ) } );
	await page.goto( "/" );
	const table  = page.locator( 'section[data-dataset-id="notifications"]' );
	await table.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
	await expect( table.getByText( /50 loaded, back to 27 Sep/ ) ).toBeVisible();
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const dialog = page.getByRole( "dialog" );
	await dialog.getByRole( "button", { name: "Add pre-filter" } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "Previous month" );
	await choose( page, dialog, "Condition 1 field", "Posted on phone" );
	await choose( page, dialog, "Condition 1 operator", "This month" );
	await dialog.getByRole( "button", { name: "Add condition", exact: true } ).click();
	await choose( page, dialog, "Condition 2 field", "Received" );
	await choose( page, dialog, "Condition 2 operator", "Last month" );
	await expect( dialog.getByRole( "spinbutton", { name: /Days/ } ) ).toHaveCount( 0 );
	await dialog.getByRole( "button", { name: "Save pre-filter" } ).click();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	const tab    = table.getByRole( "button", { name: /^Previous month/ } );
	await expect( tab ).toHaveText( /0\+$/ );
	return { table, tab };
}
test( "last month automatically distinguishes a partial page from a complete zero", async ( { page } ) => {
	const { table, tab } = await previousMonth( page );
	await tab.focus();
	await page.keyboard.press( "Enter" );
	await expect( tab ).toBeFocused();
	await expect( tab ).toHaveText( /0$/ );
	await expect( tab ).toBeFocused();
	await expect( table.getByRole( "button", { name: /^All\s*53/ } ) ).toBeVisible();
	await expect( table.getByText( /Period not reached/ ) ).toHaveCount( 0 );
} );

for ( const moveFocus of [ false, true ] ) {
	test(
		moveFocus
			? "period fill keeps focus on another control"
			: "period fill restores focus when Load older disappears",
		async ( { page } ) => {
			await page.setViewportSize( { width: moveFocus ? 1280 : 390, height: 850 } );
			await page.emulateMedia( { reducedMotion: "reduce" } );
			const { table, tab } = await previousMonth( page );
			let release          = () => {};
			const held           = new Promise<void>( ( resolve ) => {
				release = resolve;
			} );
			const started        = page.waitForRequest( ( request ) => request.url().includes( "before=" ) );
			await page.route( "**/api/notifications?**", async ( route ) => {
				await held;
				await route.continue();
			} );
			await tab.press( "Enter" );
			await started;
			const older          = table.getByRole( "button", { name: "Load older", exact: true } );
			const edit           = table.getByRole( "button", { name: "Edit table", exact: true } );
			await older.focus();
			await expect( older ).toBeFocused();
			if ( moveFocus ) {
				await edit.focus();
			}
			release();
			await expect( older ).toHaveCount( 0 );
			await expect(
				moveFocus ? edit : table.getByRole( "button", { name: "Refresh table", exact: true } )
			).toBeFocused();
			await expect( tab ).toHaveText( /0$/ );
		}
	);
}

test( "a full month stops at 1,000 with focus and Load older available", async ( { page } ) => {
	await page.emulateMedia( { reducedMotion: "reduce" } );
	let continuations    = 0;
	let headCalls        = 0;
	let arrivals         = 0;
	await page.route( "**/api/notifications?**", async ( route ) => {
		const params = new URL( route.request().url() ).searchParams;
		const cursor = params.get( "before" );
		const start  = cursor === null ? -arrivals : Number( cursor );
		if ( cursor === null ) {
			headCalls++;
		} else {
			continuations++;
		}
		const limit  = Number( params.get( "limit" ) );
		const items  = Array.from( { length: limit }, ( _, i ) => ( {
			receiptId: "id-" + ( start + i ),
			receivedAt: "2026-09-27T02:00:00Z",
			postedAt: Date.parse( "2026-09-27T02:00:00Z" ),
			title: "Synthetic",
		} ) );
		await route.fulfill( { json: { items, nextCursor: start >= 1000 ? null : String( start + limit ) } } );
	} );
	const { table, tab } = await previousMonth( page );
	await tab.press( "Enter" );
	await expect(
		table.locator( "p" ).filter( { hasText: /back to 27 Sept? .*Period not reached.*Choose Load older/ } )
	).toBeVisible( { timeout: 15000 } );
	await expect( tab ).toBeFocused();
	await expect( tab ).toHaveText( /0\+$/ );
	expect( continuations ).toBe( 19 );
	for ( const width of [ 1280, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 850 } );
		expect( await page.evaluate( () => document.documentElement.scrollWidth <= innerWidth ) ).toBeTruthy();
	}
	const all            = table.getByRole( "button", { name: /^All/ } ).first();
	const refresh        = table.getByRole( "button", { name: "Refresh table", exact: true } );
	const paused         = table.getByText( /Refresh paused to keep loaded history/ );
	arrivals             = 1;
	await refresh.click();
	await expect( paused ).toBeVisible();
	await expect( all ).toHaveText( /1,000\+$/ );
	expect( [ headCalls, continuations ] ).toEqual( [ 2, 19 ] );

	const olderCursor = page.waitForRequest(
		( request ) => new URL( request.url() ).searchParams.get( "before" ) === "1000"
	);
	await table.getByRole( "button", { name: "Load older", exact: true } ).click();
	await olderCursor;
	await expect( all ).toHaveText( /1,050\+$/ );
	arrivals          = 0;
	await refresh.click();
	await expect( tab ).toHaveText( /0$/ );
	await expect( all ).toHaveText( /1,050$/ );

	arrivals = 2;
	await page.clock.fastForward( "00:00:30" );
	await expect( paused ).toBeVisible();
	await expect( all ).toHaveText( /1,050\+$/ );
	await page.clock.fastForward( "00:01:00" );
	expect( [ headCalls, continuations ] ).toEqual( [ 4, 20 ] );
} );
test( "switching back to All ignores a delayed period continuation", async ( { page } ) => {
	const { table, tab } = await previousMonth( page );
	let release          = () => {};
	const held           = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	const started        = page.waitForRequest( ( request ) => request.url().includes( "before=" ) );
	await page.route( "**/api/notifications?**", async ( route ) => {
		await held;
		await route.continue();
	} );
	await tab.click();
	const request        = await started;
	await table.getByRole( "button", { name: /^All/ } ).first().click();
	release();
	await request.response();
	await expect( table.getByText( /50 loaded, back to 27 Sep/ ) ).toBeVisible();
	await expect( tab ).toHaveText( /0\+$/ );
} );
