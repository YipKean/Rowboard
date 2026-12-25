import { test, expect, type Locator, type Page } from "@playwright/test";

async function connectLive( page: Page, token = "browser-test" ) {
	await page.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( token );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
}

async function editTable( card: Locator ) {
	await card.getByRole( "button", { name: "Edit table", exact: true } ).click();
	return card.getByRole( "dialog", { name: "Edit table", exact: true } );
}

async function editWorkspace( page: Page ) {
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
	return page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
}

async function editWorkspaceFromMenu( page: Page ) {
	await page.getByRole( "button", { name: "Menu", exact: true } ).click();
	return editWorkspace( page );
}

async function done( dialog: Locator ) {
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
}

async function addTable( page: Page ) {
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const dialog        = page.getByRole( "dialog", { name: "Add table", exact: true } );
	const dataset       = dialog.getByRole( "button", { name: /^Dataset:/ } );
	await expect( dataset ).toBeFocused();
	await dataset.press( "ArrowDown" );
	const notifications = dialog.getByRole( "menuitemradio", { name: "Notifications (live)", exact: true } );
	await expect( notifications ).toBeFocused();
	await notifications.press( "Enter" );
	await expect( dataset ).toBeFocused();
	await dialog.getByRole( "button", { name: "Add table", exact: true } ).click();
}

async function showSettings( dialog: Locator, title: string ) {
	const summary = dialog.locator( "summary" ).filter( { hasText: title } );
	await summary.click();
	await expect( summary.locator( ".." ) ).toHaveAttribute( "data-open", "true" );
}

test( "live receipts show parsed amounts and pending status on desktop and mobile", async ( { page } ) => {
	const fixture   = "http://127.0.0.1:3100/__test/";
	const pending   = {
		state: "pending",
		kind: null,
		amount: null,
		currency: null,
		direction: null,
		merchant: null,
	};
	const completed = {
		state: "completed",
		kind: "transaction",
		amount: "18.90",
		currency: "MYR",
		direction: "debit",
		merchant: "Example shop",
	};
	await page.request.post( fixture + "reset" );
	try {
		for ( const [ title, processed ] of [
			[ "Pending bank notification", pending ],
			[ "Parsed bank notification", completed ],
		] as const ) {
			const response = await page.request.post( fixture + "add", { data: { title, processed } } );
			expect( response.ok() ).toBe( true );
		}
		await page.setViewportSize( { width: 1280, height: 900 } );
		await page.goto( "/" );
		await connectLive( page );
		const live = page.locator( '[data-dataset-id="notifications"]' );
		await expect( live.getByRole( "columnheader", { name: /^Amount/ } ) ).toBeVisible();
		await expect( live.getByRole( "columnheader", { name: /^Message/ } ) ).toBeVisible();
		await expect(
			live
				.getByRole( "row" )
				.filter( { hasText: "Parsed bank notification" } )
				.getByText( "MYR 18.90", { exact: true } )
		).toBeVisible();
		await expect(
			live
				.getByRole( "row" )
				.filter( { hasText: "Pending bank notification" } )
				.getByText( "Pending", { exact: true } )
		).toBeVisible();
		await page.setViewportSize( { width: 390, height: 844 } );
		await expect( live.getByText( "MYR 18.90", { exact: true } ).filter( { visible: true } ) ).toBeVisible();
		await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 390 );
	} finally {
		await page.request.post( fixture + "reset" );
	}
} );

test( "the keyboard grip moves a short table beside a taller table", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	const tables = page.locator( "[data-table-id]" );
	const first  = tables.nth( 0 );
	const second = tables.nth( 1 );
	await expect( second.getByRole( "status" ) ).toContainText( "12 records shown" );
	const handle = first.getByRole( "button", { name: /^Reorder / } );
	await handle.focus();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
	await expect( page.getByRole( "status" ).filter( { hasText: "over position 1 of 3" } ) ).toBeVisible();
	// dnd-kit attaches the keyboard listener on the next timer turn.
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowRight" );
	await expect( page.getByRole( "status" ).filter( { hasText: "over position 2 of 3" } ) ).toBeVisible();
	await page.keyboard.press( "Space" );
	await expect( first ).toHaveAttribute( "data-table-id", "table-demo" );
	await expect( second ).toHaveAttribute( "data-table-id", "table-notifications" );
} );

test( "mobile live read failures distinguish missing and retained records until retry", async ( { page } ) => {
	await page.setViewportSize( { width: 390, height: 844 } );
	let fail      = true;
	const items   = [ "Demo Transit", "Demo Library", "Demo Market" ].map( ( appName, index ) => ( {
		receiptId: `demo-${ index }`,
		receivedAt: new Date( Date.UTC( 2026, 11, 13, 6, 25 - index * 5 ) ).toISOString(),
		packageName: "com.test.transport",
		appName,
		title: [ "Train arriving", "Book ready", "Order packed" ][ index ],
		text: "Fictional notification",
	} ) );
	await page.route( "**/api/notifications?**", ( route ) =>
		fail ? route.fulfill( { status: 503, json: {} } ) : route.fulfill( { json: { items, nextCursor: null } } )
	);
	await page.goto( "/" );
	await connectLive( page );
	const live    = page.locator( '[data-dataset-id="notifications"]' );
	const alert   = live.getByRole( "alert" );
	const refresh = live.getByRole( "button", { name: "Refresh table", exact: true } );
	const cards   = live.locator( ":scope > ul > li" );
	await expect( alert ).toHaveText( "Unable to load this dataset." );
	await expect( cards ).toHaveCount( 0 );

	fail            = false;
	await refresh.click();
	await expect( cards ).toHaveCount( 3 );
	const refreshed = await live
		.locator( "footer" )
		.getByText( /^Last refreshed/ )
		.innerText();
	const timestamp = refreshed.split( "\n" )[ 0 ].replace( "Last refreshed ", "" );
	expect( timestamp ).toBeTruthy();
	fail            = true;
	await refresh.click();
	await expect( alert ).toHaveCount( 1 );
	await expect( alert ).toHaveText( `Refresh failed. Showing records from ${ timestamp }.`, {
		useInnerText: true,
	} );
	await expect( cards ).toHaveCount( 3 );
	const notice    = ( await alert.boundingBox() )!;
	expect( notice.y + notice.height ).toBeLessThanOrEqual( ( await cards.first().boundingBox() )!.y );

	fail = false;
	items.pop();
	await refresh.press( "Enter" );
	await expect( cards ).toHaveCount( 2 );
	await expect( alert ).toHaveCount( 0 );
} );

test( "live polling yields to manual reads, preserves stale data, pauses when hidden, and locks on rejection", async ( {
	page,
} ) => {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.clock.install( { time: new Date( "2026-09-29T00:00:00Z" ) } );
	await page.goto( "/" );
	await connectLive( page );
	const live           = page.locator( '[data-dataset-id="notifications"]' );
	await expect( live.getByRole( "status" ) ).toContainText( "50 records shown" );
	const editor         = await editTable( live );
	await showSettings( editor, "Table settings" );
	await editor.getByLabel( "Refresh seconds" ).fill( "10" );
	await editor.getByLabel( "Refresh seconds" ).press( "Tab" );
	await done( editor );
	let release          = () => {};
	let releaseManual    = () => {};
	let started          = () => {};
	const pending        = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	const manualPending  = new Promise<void>( ( resolve ) => {
		releaseManual = resolve;
	} );
	const startedPromise = new Promise<void>( ( resolve ) => {
		started = resolve;
	} );
	let reads            = 0;
	await page.route( "**/api/notifications?**", async ( route ) => {
		reads += 1;
		if ( reads === 1 ) {
			started();
			await pending;
			await route.fulfill( { json: { items: [], nextCursor: null } } ).catch( () => {} );
		} else {
			await manualPending;
			await route.continue();
		}
	} );
	await page.clock.fastForward( "00:00:10" );
	await startedPromise;
	await page.clock.fastForward( "00:01:00" );
	expect( reads ).toBe( 1 );
	const refresh        = live.getByRole( "button", { name: "Refresh table", exact: true } );
	await refresh.scrollIntoViewIfNeeded();
	const refreshStart   = ( await refresh.boundingBox() )!;
	await page.mouse.move( refreshStart.x + 22, refreshStart.y + 22 );
	await expect.poll( async () => ( await refresh.boundingBox() )?.width ).toBeGreaterThan( 44 );
	const refreshPreview = ( await refresh.boundingBox() )!;
	expect( refreshPreview.x + refreshPreview.width ).toBeCloseTo( refreshStart.x + refreshStart.width );
	await page.mouse.click( refreshStart.x + 22, refreshStart.y + 22 );
	await expect.poll( () => reads ).toBe( 2 );
	const refreshing     = live.getByRole( "button", { name: "Refreshing…" } );
	await expect( refreshing ).toHaveAttribute( "aria-busy", "true" );
	await expect( refreshing ).toHaveAttribute( "data-loading", "true" );
	await expect( refreshing ).toHaveAttribute( "data-expanded", "true" );
	releaseManual();
	release();
	await expect( live.getByRole( "status" ) ).toContainText( "Table refreshed · 50 records shown" );
	await page.mouse.move( 0, 0 );
	await expect( refresh ).toHaveAttribute( "data-expanded", "false" );
	await page.unroute( "**/api/notifications?**" );
	await page.route( "**/api/notifications?**", ( route ) => {
		reads += 1;
		return route.fulfill( { status: 503, json: {} } );
	} );
	await page.clock.fastForward( "00:00:10" );
	await expect( live.getByRole( "alert" ) ).toContainText( "out of date" );
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 50 );
	await page.evaluate( () => {
		Object.defineProperty( document, "visibilityState", { configurable: true, value: "hidden" } );
		document.dispatchEvent( new Event( "visibilitychange" ) );
	} );
	await expect( live ).toContainText( "paused while this tab is hidden" );
	const beforeHidden   = reads;
	await page.clock.fastForward( "00:01:00" );
	expect( reads ).toBe( beforeHidden );
	await page.unroute( "**/api/notifications?**" );
	await page.route( "**/api/notifications?**", ( route ) => {
		reads += 1;
		return route.fulfill( { status: 401, json: {} } );
	} );
	await page.evaluate( () => {
		Object.defineProperty( document, "visibilityState", { configurable: true, value: "visible" } );
		document.dispatchEvent( new Event( "visibilitychange" ) );
	} );
	await expect( page.getByText( "The source rejected this token.", { exact: false } ) ).toBeVisible();
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 0 );
	const afterLock      = reads;
	await page.clock.fastForward( "00:01:00" );
	expect( reads ).toBe( afterLock );
} );

test( "renders the default two-half and full demo layout with responsive table geometry", async ( {
	page,
}, testInfo ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await expect( page.getByRole( "heading", { name: "Dashboard views" } ) ).toBeVisible();
	const cards        = page.locator( "section[data-dataset-id]" );
	await expect( cards ).toHaveCount( 3 );
	await expect( page.locator( '[data-dataset-id="demo-field-notes"]' ) ).toHaveCount( 2 );
	await expect( page.locator( '[data-fetch-limit="50"]' ) ).toHaveCount( 3 );
	await expect( cards.nth( 1 ).getByText( "12 records shown", { exact: false } ) ).toBeVisible();
	await cards.nth( 1 ).getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( cards.nth( 1 ).getByRole( "status" ) ).toContainText( "Table refreshed" );
	const geometry     = await page.evaluate( () => {
		const cards    = [ ...document.querySelectorAll( "section[data-dataset-id]" ) ];
		const bounds   = cards.map( ( card ) => card.getBoundingClientRect() );
		const viewport = document.querySelector( "[data-table-viewport]" );
		const header   = document.querySelector( "[data-table-viewport] thead th" );
		return {
			widths: bounds.map( ( item ) => item.width ),
			lefts: bounds.map( ( item ) => item.left ),
			viewportOverflow: viewport ? getComputedStyle( viewport ).overflow : "",
			headerPosition: header ? getComputedStyle( header ).position : "",
		};
	} );
	expect( geometry.widths[ 2 ] ).toBeGreaterThan( geometry.widths[ 0 ] * 1.7 );
	expect( geometry.lefts[ 0 ] ).toBeLessThan( geometry.lefts[ 1 ] );
	expect( geometry.viewportOverflow ).toBe( "auto" );
	expect( geometry.headerPosition ).toBe( "sticky" );
	for ( const control of await page.locator( "button:visible, select:visible, input:visible" ).all() ) {
		const bounds = await control.boundingBox();
		if ( bounds ) {
			expect( bounds.height ).toBeGreaterThanOrEqual( 44 );
		}
	}
	await page.screenshot( { path: testInfo.outputPath( "dashboard-desktop.png" ), fullPage: false } );
	await page.setViewportSize( { width: 1920, height: 900 } );
	const wideCard     = await cards.nth( 2 ).boundingBox();
	expect( wideCard?.width ).toBeGreaterThan( 1500 );
	const wideEditor   = await editTable( cards.nth( 2 ) );
	await expect( wideEditor.getByRole( "textbox", { name: "Table title" } ) ).toBeVisible();
	await expect( wideEditor.getByRole( "button", { name: /^Table width: Full width/ } ) ).toBeVisible();
	const fieldPanel   = await wideEditor
		.getByRole( "region", { name: "Table fields", exact: true } )
		.boundingBox();
	const filterPanel  = await wideEditor
		.getByRole( "region", { name: "Pre-filters", exact: true } )
		.boundingBox();
	expect( Math.abs( ( fieldPanel?.y ?? -10 ) - ( filterPanel?.y ?? 10 ) ) ).toBeLessThan( 2 );
	expect( fieldPanel?.x ).toBeLessThan( filterPanel?.x ?? -1 );
	await done( wideEditor );
	await page.setViewportSize( { width: 390, height: 844 } );
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 390 );
	const mobile       = await page.evaluate( () =>
		[ ...document.querySelectorAll( "section[data-dataset-id]" ) ].map( ( card ) => {
			const bounds = card.getBoundingClientRect();
			return { width: bounds.width, left: bounds.left };
		} )
	);
	for ( const card of mobile ) {
		expect( card.width ).toBeLessThanOrEqual( 358 );
		expect( card.left ).toBeGreaterThanOrEqual( 16 );
	}
	await page.screenshot( { path: testInfo.outputPath( "dashboard-mobile.png" ), fullPage: false } );
	await cards.nth( 1 ).screenshot( { path: testInfo.outputPath( "mobile-table.png" ) } );
	await cards.nth( 1 ).getByRole( "button", { name: "Show details" } ).first().click();
	await cards.nth( 1 ).screenshot( { path: testInfo.outputPath( "mobile-details.png" ) } );
	const detailBounds = await cards.nth( 1 ).locator( "dl:visible" ).last().boundingBox();
	expect( detailBounds?.width ).toBeLessThanOrEqual( 358 );
	await cards.nth( 1 ).getByRole( "button", { name: "Hide details" } ).click();
	await page.setViewportSize( { width: 640, height: 900 } );
	await expect( cards.nth( 1 ).getByRole( "table" ) ).toBeHidden();
	await expect( cards.nth( 1 ).getByRole( "listitem" ).first() ).toContainText( "North loop inspection" );
	const editor       = await editTable( cards.nth( 1 ) );
	for ( const control of await editor.locator( "button:visible" ).all() ) {
		const bounds = await control.boundingBox();
		// Edge can report a 44px target as 43.999992px during sheet motion.
		expect( bounds?.width ).toBeGreaterThanOrEqual( 44 - 0.0001 );
		expect( bounds?.height ).toBeGreaterThanOrEqual( 44 - 0.0001 );
	}
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 640 );
	await editor.screenshot( { path: testInfo.outputPath( "table-settings.png" ) } );
	await done( editor );
	await expect( cards.nth( 1 ).getByRole( "button", { name: "Edit table", exact: true } ) ).toBeFocused();
} );

test( "workspace navigation opens recent views and shares history with the picker", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	const sidebar       = page.getByRole( "complementary", { name: "Workspace sidebar" } );
	const workspace     = sidebar.getByRole( "group", { name: "Workspace", exact: true } );
	const pins          = sidebar.getByRole( "group", { name: "Pinned views" } );
	const recent        = sidebar.getByRole( "group", { name: "Recent", exact: true } );
	const recentButtons = recent.getByRole( "button" );
	await expect( sidebar.getByRole( "group" ).first() ).toHaveAccessibleName( "Workspace" );
	await expect( sidebar.getByRole( "button", { name: "Dashboard", exact: true } ) ).toHaveCount( 0 );
	await expect( pins.getByRole( "button" ) ).toHaveText( [ "Overview" ] );
	await expect( recent ).toContainText( "No recent unpinned views." );

	const settings = await editWorkspace( page );
	for ( const name of [ "Orders", "Payments", "Returns", "Shipments" ] ) {
		await settings.getByRole( "button", { name: "New view", exact: true } ).click();
		await settings.getByLabel( "View name", { exact: true } ).fill( name );
	}
	await done( settings );
	await expect( recentButtons ).toHaveText( [ "Shipments", "Returns", "Payments" ] );
	const lookups  = workspace.getByRole( "button", { name: "Lookups" } );
	await lookups.click();
	await expect( lookups ).toHaveAttribute( "aria-current", "page" );
	const returns  = recent.getByRole( "button", { name: "Returns", exact: true } );
	await returns.press( "Enter" );
	await expect( returns ).toHaveAttribute( "aria-current", "page" );
	await expect( returns ).toBeFocused();
	await expect( recentButtons ).toHaveText( [ "Returns", "Shipments", "Payments" ] );
	await expect( sidebar.locator( '[aria-current="page"]' ) ).toHaveCount( 1 );

	const picker       = page.getByRole( "dialog", { name: "Choose a view" } );
	const more         = page.getByRole( "button", { name: "… More", exact: true } );
	await more.click();
	const pickerRecent = picker.getByRole( "region", { name: "Recently used" } );
	await expect( pickerRecent.getByRole( "button", { name: / 1 table$/ } ) ).toHaveText( [
		/Returns/,
		/Shipments/,
		/Payments/,
	] );
	await pickerRecent.getByRole( "button", { name: "Pin Returns" } ).click();
	await expect( pins.getByRole( "button", { name: "Returns" } ) ).toHaveAttribute( "aria-current", "page" );
	await expect( returns ).toHaveCount( 0 );
	await picker.getByRole( "button", { name: "Unpin Returns" } ).click();
	await expect( returns ).toHaveAttribute( "aria-current", "page" );
	await picker.getByRole( "button", { name: "Orders 1 table" } ).click();
	await expect( recentButtons ).toHaveText( [ "Orders", "Returns", "Shipments" ] );

	await page.setViewportSize( { width: 320, height: 640 } );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	const menu   = page.getByRole( "button", { name: "Menu", exact: true } );
	await menu.click();
	const drawer = page.getByRole( "dialog", { name: "Workspace menu" } );
	await expect( drawer.getByRole( "group" ).first() ).toHaveAccessibleName( "Workspace" );
	await drawer.getByRole( "button", { name: "Shipments" } ).click();
	await expect( drawer ).toBeHidden();
	await expect( menu ).toBeFocused();
	await expect( page.getByRole( "button", { name: "Shipments 1 table" } ) ).toBeVisible();
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 320 );
} );

test( "manages local views from workspace settings", async ( { page } ) => {
	await page.setViewportSize( { width: 320, height: 760 } );
	await page.goto( "/" );
	const settings = await editWorkspaceFromMenu( page );
	const name     = settings.getByRole( "textbox", { name: "View name" } );
	const save     = settings.getByRole( "button", { name: "Save view" } );
	const remove   = settings.getByRole( "button", { name: "Delete view" } );
	const selector = settings.getByRole( "button", { name: /^Selected view:/ } );
	await expect( remove ).toBeDisabled();
	await expect( settings ).toContainText( "Keep at least one saved view" );
	await settings.getByRole( "button", { name: "Duplicate view" } ).click();
	await expect( name ).toHaveValue( "Overview copy" );
	await expect( settings ).toContainText( "3 tables" );
	await expect( settings.getByRole( "status" ) ).toHaveText( "Unsaved draft" );
	await name.fill( "   " );
	await save.click();
	await expect( settings.getByRole( "alert" ) ).toHaveText( "Enter a name for this view." );
	await expect( name ).toBeFocused();
	await name.fill( "  Field operations  " );
	await save.click();
	await expect( settings.getByRole( "status" ) ).toHaveText( "Saved this view in this browser." );
	await expect( name ).toHaveValue( "Field operations" );
	await name.fill( "Temporary name" );
	const discard  = settings.getByRole( "button", { name: "Discard changes" } );
	await discard.click();
	await expect( settings.getByRole( "button", { name: "Cancel" } ) ).toBeFocused();
	await page.keyboard.press( "Escape" );
	await expect( discard ).toBeFocused();
	await expect( name ).toHaveValue( "Temporary name" );
	await discard.click();
	await discard.click();
	await expect( name ).toHaveValue( "Field operations" );
	await selector.click();
	await settings.getByRole( "menuitemradio", { name: "Overview", exact: true } ).click();
	await expect( name ).toHaveValue( "Overview" );
	await expect( settings ).toHaveJSProperty( "scrollWidth", 320 );
	await done( settings );
	await expect( page.getByRole( "button", { name: "Menu", exact: true } ) ).toBeFocused();

	await page.reload();
	await editWorkspaceFromMenu( page );
	await expect( name ).toHaveValue( "Field operations" );
	const saved       = await page.evaluate( () =>
		JSON.parse( localStorage.getItem( "general-data-dashboard.view-config.v1" )! )
	);
	const originalIds = saved.views[ 0 ].items.map( ( table: { id: string } ) => table.id );
	const copiedIds   = saved.views[ 1 ].items.map( ( table: { id: string } ) => table.id );
	expect( originalIds ).toHaveLength( 3 );
	expect( copiedIds ).toHaveLength( 3 );
	expect( copiedIds.filter( ( id: string ) => originalIds.includes( id ) ) ).toHaveLength( 0 );
	await remove.click();
	await expect( settings ).toContainText( "Datasets and annotations will be kept." );
	await remove.click();
	await expect( settings.getByRole( "status" ) ).toHaveText( "View deleted." );
	await expect( name ).toHaveValue( "Overview" );
	await expect( remove ).toBeDisabled();
	await page.reload();
	await editWorkspaceFromMenu( page );
	await selector.click();
	await expect( settings.getByRole( "menuitemradio" ) ).toHaveCount( 1 );
} );

test( "saved views survive reload while other view drafts and runtime state do not", async ( { page } ) => {
	await page.goto( "/" );
	let workspace = await editWorkspace( page );
	await workspace.getByLabel( "View name", { exact: true } ).fill( "Saved overview" );
	await done( workspace );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	workspace     = await editWorkspace( page );
	await workspace.getByLabel( "View name", { exact: true } ).fill( "Temporary overview" );
	await workspace.getByRole( "button", { name: "New view", exact: true } ).click();
	await workspace.getByLabel( "View name", { exact: true } ).fill( "Second view" );
	await done( workspace );
	const card    = page.locator( "section[data-dataset-id]" ).first();
	const editor  = await editTable( card );
	await showSettings( editor, "Table settings" );
	await editor.getByRole( "button", { name: /^Dataset:/ } ).click();
	await editor.getByRole( "menuitemradio", { name: "Field notes (demo)", exact: true } ).click();
	await editor.getByLabel( "Visible rows", { exact: true } ).fill( "5" );
	await editor.getByLabel( "Visible rows", { exact: true } ).press( "Tab" );
	await done( editor );
	await card.getByRole( "button", { name: "Show details" } ).first().click();
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await page.reload();
	await expect( page.getByRole( "button", { name: "Second view 1 table", exact: true } ) ).toBeVisible();
	await expect( card ).toHaveAttribute( "data-visible-rows", "5" );
	await expect( card.getByRole( "button", { name: "Hide details" } ) ).toHaveCount( 0 );
	await page
		.getByRole( "navigation", { name: "Saved views" } )
		.getByRole( "button", { name: /^Second view/ } )
		.click();
	await page.getByRole( "button", { name: "Saved overview 3 tables", exact: true } ).click();
	await expect(
		page
			.getByRole( "navigation", { name: "Saved views" } )
			.getByRole( "button", { name: "Saved overview 3 tables", exact: true } )
	).toBeVisible();
	await expect( page.locator( "section[data-dataset-id]" ) ).toHaveCount( 3 );
} );

test( "live tables poll independently and retain source filtering and exhausted-page pauses", async ( {
	page,
} ) => {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.clock.install( { time: new Date( "2026-09-29T00:00:00Z" ) } );
	await page.goto( "/" );
	await connectLive( page );
	await addTable( page );
	const live   = page.locator( '[data-dataset-id="notifications"]' );
	await expect( live ).toHaveCount( 2 );
	for ( const card of await live.all() ) {
		await expect( card.getByRole( "status" ) ).toContainText( "50 records shown" );
	}
	await live.first().getByRole( "button", { name: "Show details" } ).first().click();
	await page.request.post( "http://127.0.0.1:3100/__test/add", {
		data: { title: "Independent poll arrival", receivedAt: "2026-09-29T00:00:01Z" },
	} );
	await page.clock.fastForward( "00:00:30" );
	await expect( live.last() ).toContainText( "Independent poll arrival" );
	await expect( live.first() ).not.toContainText( "Independent poll arrival" );
	await live.first().getByRole( "button", { name: "Hide details" } ).click();
	await expect( live.first() ).toContainText( "Independent poll arrival" );
	await live.first().getByRole( "button", { name: "Load older", exact: true } ).click();
	// The 54 loaded records make a second page of 50, and Load older shows it.
	await expect( live.first().getByRole( "status" ) ).toContainText( "Showing 51–54 of 54 records" );
	await expect( live.first() ).toContainText( "Auto-refresh paused while viewing older records" );
	await page.request.post( "http://127.0.0.1:3100/__test/add", {
		data: { title: "Older page stays still", receivedAt: "2026-09-29T00:00:32Z" },
	} );
	await page.clock.fastForward( "00:00:30" );
	await expect( live.last() ).toContainText( "Older page stays still" );
	await expect( live.first() ).not.toContainText( "Older page stays still" );
	const editor = await editTable( live.first() );
	await showSettings( editor, "Source-supported filters" );
	await editor.getByRole( "button", { name: "Add source filter" } ).click();
	await editor.getByRole( "button", { name: /^Value:/ } ).click();
	await editor.getByRole( "menuitemradio", { name: "Test chat", exact: true } ).click();
	await done( editor );
	await expect( live.first().getByRole( "status" ) ).toContainText( "28 records shown" );
	await expect( live.last().getByRole( "status" ) ).toContainText( "50 records shown" );
	await page.reload();
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 0 );
	await expect(
		live.first().getByRole( "button", { name: "Connect live source", exact: true } )
	).toBeVisible();
} );

test( "keeps table exploration independent and saves only validated configuration", async ( { page } ) => {
	await page.goto( "/" );
	const demoCards  = page.locator( '[data-dataset-id="demo-field-notes"]' );
	const firstDemo  = demoCards.first();
	const editor     = await editTable( firstDemo );
	await showSettings( editor, "Table settings" );
	const rowSetting = editor.getByLabel( "Visible rows" );
	await rowSetting.fill( "5" );
	await rowSetting.press( "Tab" );
	await expect( firstDemo ).toHaveAttribute( "data-visible-rows", "5" );
	await expect( rowSetting ).toHaveValue( "5" );
	await rowSetting.fill( "" );
	await rowSetting.pressSequentially( "10" );
	await rowSetting.press( "Tab" );
	await expect( firstDemo ).toHaveAttribute( "data-visible-rows", "10" );
	await done( editor );
	await firstDemo.getByRole( "button", { name: "Show details" } ).first().click();
	await expect( firstDemo.getByText( "Auto-refresh paused while viewing details" ) ).toBeVisible();
	await expect( demoCards.nth( 1 ).getByText( "Auto-refresh every 30 seconds" ) ).toBeVisible();
	await firstDemo.getByRole( "button", { name: "Hide details" } ).first().click();
	await expect( firstDemo.getByText( "Auto-refresh every 30 seconds" ) ).toBeVisible();

	await connectLive( page, "synthetic-secret" );
	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();
	const stored = await page.evaluate( () =>
		window.localStorage.getItem( "general-data-dashboard.view-config.v1" )
	);
	expect( stored ).toBeTruthy();
	expect( stored ).not.toContain( "synthetic-secret" );
	const parsed = JSON.parse( stored || "{}" ) as Record<string, unknown>;
	expect( parsed.version ).toBe( 1 );
	expect( parsed.records ).toBeUndefined();
	expect( parsed.credential ).toBeUndefined();

	await addTable( page );
	await expect( page.locator( "section[data-dataset-id]" ) ).toHaveCount( 4 );
	const last       = page.locator( "section[data-dataset-id]" ).last();
	const lastEditor = await editTable( last );
	page.once( "dialog", ( dialog ) => dialog.accept() );
	await lastEditor.getByRole( "button", { name: "Remove table" } ).click();
	await expect( page.locator( "section[data-dataset-id]" ) ).toHaveCount( 3 );
} );

test( "reviews receiver-backed records with a shared Smart Lookup and a saved pre-filter", async ( {
	page,
} ) => {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.goto( "/" );
	const live = page.locator( '[data-dataset-id="notifications"]' );
	await connectLive( page );
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 50 );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByLabel( "Lookup name" ).fill( "Review types" );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	const list     = page.getByRole( "article" ).filter( { hasText: "Review types" } );
	await list.getByRole( "button", { name: "Edit Review types", exact: true } ).click();
	const editList = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await editList.getByLabel( /Add values/ ).fill( "Sample\nOther" );
	await editList.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( list.getByText( "Sample", { exact: true } ) ).toBeVisible();

	await page
		.getByRole( "complementary", { name: "Workspace sidebar" } )
		.getByRole( "button", { name: "Overview", exact: true } )
		.click();
	await live.getByRole( "button", { name: "Add field", exact: true } ).click();
	const fieldEditor = page.getByRole( "dialog" );
	await fieldEditor.getByLabel( "Field name", { exact: true } ).fill( "Review type" );
	await fieldEditor.getByRole( "button", { name: /^Field type/ } ).click();
	await fieldEditor.getByRole( "menuitemradio", { name: "Single select", exact: true } ).click();
	await fieldEditor.getByRole( "button", { name: /^Choice source/ } ).click();
	await fieldEditor.getByRole( "menuitemradio", { name: "Saved list", exact: true } ).click();
	await fieldEditor.getByLabel( "Enable Smart Lookup" ).check();
	await fieldEditor.getByRole( "checkbox", { name: "Title", exact: true } ).check();
	await fieldEditor.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
	await fieldEditor.locator( "summary" ).filter( { hasText: "Suggestion rules" } ).click();
	await fieldEditor
		.locator( "summary" )
		.filter( { hasText: /^Sample/ } )
		.click();
	const keyword     = fieldEditor.getByLabel( "Add keyword for Sample" );
	await keyword.fill( "synthetic notification" );
	await keyword.press( "Enter" );
	await fieldEditor.getByRole( "button", { name: "Add field", exact: true } ).click();

	const receipt = live.locator( "tr[data-record-id]" ).filter( { hasText: "Synthetic notification <script>" } );
	await expect( receipt.getByText( "Needs review", { exact: true } ) ).toBeVisible();
	await expect( receipt.getByText( /Suggested · matched/ ) ).toHaveCount( 0 );
	const choice  = receipt.getByRole( "button", { name: /^Change Review type for / } );
	const picker  = page.getByRole( "dialog", { name: "Choose Review type", exact: true } );
	await choice.click();
	await expect( picker.getByText( /Suggested · matched “synthetic notification”/ ) ).toBeVisible();
	await picker.getByRole( "button", { name: "Close choose review type", exact: true } ).click();
	await receipt.getByRole( "button", { name: /^Confirm / } ).click();
	await expect( choice ).toBeFocused();
	await expect( receipt.getByText( /Confirmed/ ) ).toBeVisible();
	await choice.click();
	await picker.getByRole( "button", { name: /^Record review status:/ } ).click();
	await picker.getByRole( "menuitemradio", { name: "Reviewed", exact: true } ).click();
	await picker.getByLabel( "Search review type" ).fill( "Created choice" );
	await picker.getByRole( "button", { name: "Create and assign", exact: true } ).click();
	await expect( choice ).toContainText( "Created choice" );
	await live.getByRole( "button", { name: "Undo last data edit", exact: true } ).click();
	await expect( choice ).toContainText( "Sample" );
	await choice.click();
	await expect( picker.getByRole( "button", { name: "Created choice", exact: true } ) ).toHaveCount( 0 );
	await expect(
		picker.getByRole( "button", { name: "Record review status: Reviewed", exact: true } )
	).toBeVisible();
	await picker.getByRole( "button", { name: "Close choose review type", exact: true } ).click();

	const tableEditor = await editTable( live );
	await tableEditor.getByRole( "button", { name: "Add pre-filter" } ).click();
	await tableEditor.getByLabel( "Filter name" ).fill( "Synthetic receipt" );
	await tableEditor.getByRole( "button", { name: "Condition 1 field" } ).click();
	await page.getByRole( "menuitemradio", { name: "Title", exact: true } ).click();
	await tableEditor.getByLabel( "Condition 1 text" ).fill( "Synthetic notification" );
	await tableEditor.getByRole( "button", { name: "Save pre-filter" } ).click();
	await done( tableEditor );
	const preset      = live.getByRole( "button", { name: /^Synthetic receipt/ } );
	await preset.click();
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 1 );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();

	await page.reload();
	await expect( live.locator( "[data-saved-records]" ) ).toContainText( "Saved on this device" );
	await connectLive( page );
	await expect( live.locator( "[data-saved-records]" ) ).toHaveCount( 0 );
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 50 );
	await preset.click();
	await expect( live.locator( "tr[data-record-id]" ) ).toHaveCount( 1 );
	await expect( receipt.getByText( /Confirmed/ ) ).toBeVisible();
	await choice.click();
	await expect(
		picker.getByRole( "button", { name: "Record review status: Reviewed", exact: true } )
	).toBeVisible();
} );

test( "sorts source columns in Edit table and saves the order for that table", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 960 } );
	await page.goto( "/" );
	const demos        = page.locator( '[data-dataset-id="demo-field-notes"]' );
	const demo         = demos.first();
	const editor       = await editTable( demo );
	await expect( editor ).toHaveCSS( "transform", "none" );
	const status       = editor.getByRole( "button", { name: "Reorder Status", exact: true } );
	const region       = editor.getByRole( "button", { name: "Reorder Region", exact: true } );
	const from         = ( await status.boundingBox() )!;
	const to           = ( await region.boundingBox() )!;
	const x            = from.x + from.width / 2;
	const y            = from.y + from.height / 2;
	await page.mouse.move( x, y );
	await page.mouse.down();
	await page.mouse.move( x, y - 10 );
	await expect( editor.locator( "[data-field-drag-preview]" ) ).toBeVisible();
	await page.mouse.move( to.x + to.width / 2, to.y + to.height / 2, { steps: 10 } );
	await expect(
		editor.getByRole( "status" ).filter( { hasText: "Status over position 2 of 4." } )
	).toBeVisible();
	await page.mouse.up();
	await expect( editor.locator( "[data-field-id]" ).nth( 1 ) ).toHaveAttribute( "data-field-id", "status" );
	await region.focus();
	await page.keyboard.press( "Space" );
	await expect(
		editor.getByRole( "status" ).filter( { hasText: "Region over position 3 of 4." } )
	).toBeVisible();
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowDown" );
	await expect(
		editor.getByRole( "status" ).filter( { hasText: "Region over position 4 of 4." } )
	).toBeVisible();
	await page.keyboard.press( "Space" );
	await expect( editor.locator( "[data-field-id]" ).last() ).toHaveAttribute( "data-field-id", "region" );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click( { delay: 75 } );
	await expect( editor ).toBeHidden();
	const firstColumns = demo.getByRole( "columnheader" );
	await expect( firstColumns.nth( 1 ) ).toHaveText( "Status" );
	await expect( demos.last().getByRole( "columnheader" ).nth( 1 ) ).toHaveText( "Region" );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await page.reload();
	await expect( firstColumns.nth( 1 ) ).toHaveText( "Status" );
} );

test( "keeps the phone field editor and unchanged inputs safe for undo", async ( { page } ) => {
	await page.setViewportSize( { width: 320, height: 740 } );
	await page.addInitScript( () => {
		Object.defineProperty( crypto, "randomUUID", { value: undefined } );
	} );
	await page.goto( "/" );
	const demo          = page.locator( '[data-dataset-id="demo-field-notes"]' ).first();
	const addField      = demo.getByRole( "button", { name: "Add field", exact: true } );
	await expect( addField ).toBeEnabled();
	const pen           = demo.getByRole( "button", { name: "Edit table", exact: true } );
	const undo          = demo.getByRole( "button", { name: "Undo last data edit", exact: true } );
	await addField.scrollIntoViewIfNeeded();
	const collapsedAdd  = ( await addField.boundingBox() )!;
	const collapsedPen  = ( await pen.boundingBox() )!;
	const collapsedUndo = ( await undo.boundingBox() )!;
	expect( collapsedPen.x - ( collapsedAdd.x + collapsedAdd.width ) ).toBeCloseTo( 8 );
	expect( collapsedUndo.x - ( collapsedPen.x + collapsedPen.width ) ).toBeCloseTo( 8 );
	await page.mouse.move( collapsedAdd.x + 22, collapsedAdd.y + 22 );
	await expect.poll( async () => ( await addField.boundingBox() )?.width ).toBeGreaterThan( 44 );
	const expandedAdd   = ( await addField.boundingBox() )!;
	expect( expandedAdd.x + expandedAdd.width ).toBeCloseTo( collapsedAdd.x + collapsedAdd.width );
	await page.mouse.click( collapsedAdd.x + 22, collapsedAdd.y + 22 );
	const fieldDialog   = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await expect( fieldDialog.getByRole( "textbox", { name: "Field name" } ) ).toBeFocused();
	await fieldDialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( fieldDialog ).toBeHidden();
	const initialPen    = await pen.boundingBox();
	await pen.press( "Shift+Tab" );
	await expect( addField ).toBeFocused();
	await expect.poll( async () => ( await addField.boundingBox() )?.width ).toBeGreaterThan( 44 );
	expect( ( await pen.boundingBox() )?.x ).toBe( initialPen?.x );
	await addField.press( "Enter" );
	const fieldName     = fieldDialog.getByRole( "textbox", { name: "Field name", exact: true } );
	await expect( fieldName ).toBeFocused();
	await fieldDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( fieldDialog.getByRole( "alert" ) ).toContainText( /name/i );
	await expect( fieldName ).toBeFocused();
	await fieldName.fill( "Reviewer note" );
	await fieldDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( fieldDialog ).toBeHidden();
	await expect( addField ).toBeFocused();
	const mobileEditor  = await editTable( demo );
	await mobileEditor.getByRole( "button", { name: /^Mobile view/ } ).click();
	await mobileEditor.getByRole( "menuitemradio", { name: "Summary", exact: true } ).click();
	await mobileEditor.getByRole( "button", { name: /^Mobile pin 1/ } ).click();
	await mobileEditor.getByRole( "menuitemradio", { name: "Region", exact: true } ).click();
	await done( mobileEditor );
	const firstCard     = demo.getByRole( "listitem" ).first();
	await expect( firstCard ).toContainText( "Region" );
	await expect( firstCard.getByRole( "textbox", { name: /^Reviewer note for / } ) ).toHaveCount( 0 );
	await firstCard.getByRole( "button", { name: /^Show editable review fields for / } ).click();
	await expect( firstCard.getByRole( "textbox", { name: /^Reviewer note for / } ) ).toBeVisible();

	await page.setViewportSize( { width: 1280, height: 840 } );
	const notes         = demo.getByRole( "textbox", { name: /^Reviewer note for / } );
	await notes.first().fill( "Checked in person" );
	await notes.first().press( "Tab" );
	const reviewStorage = () => page.evaluate( () => localStorage.getItem( "general-data-dashboard.review.v1" ) );
	const savedEdit     = await reviewStorage();
	await notes.first().focus();
	await notes.first().press( "Tab" );
	await notes.nth( 1 ).focus();
	await notes.nth( 1 ).press( "Tab" );
	expect( await reviewStorage() ).toBe( savedEdit );
	await demo.getByRole( "button", { name: "Undo last data edit", exact: true } ).click();
	await expect( notes.first() ).toHaveValue( "" );
	await expect( notes.nth( 1 ) ).toHaveValue( "" );
	await notes.first().fill( "Restore with field" );
	await notes.first().press( "Tab" );
	const editor        = await editTable( demo );
	await editor.getByRole( "button", { name: "Delete Reviewer note", exact: true } ).click();
	const confirmation  = page.getByRole( "dialog", { name: "Delete field", exact: true } );
	await confirmation.getByRole( "button", { name: "Delete field", exact: true } ).click();
	await done( editor );
	await expect( notes ).toHaveCount( 0 );
	await demo.getByRole( "button", { name: "Undo last data edit", exact: true } ).click();
	await expect( notes.first() ).toHaveValue( "Restore with field" );
} );
