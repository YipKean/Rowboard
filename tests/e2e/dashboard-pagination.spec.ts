import { test, expect, type Locator, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";

async function connectLive( page: Page ) {
	await page.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
	await dialogsClosed( page );
}

async function setPageSize( card: Locator, value: string ) {
	await card.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const editor = card.getByRole( "dialog", { name: "Edit table", exact: true } );
	const field  = editor.getByLabel( "Records per page", { exact: true } );
	await field.fill( value );
	await field.press( "Enter" );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( card.page() );
}

const demoCard    = ( page: Page ) => page.locator( '[data-table-id="table-demo"] section[data-dataset-id]' );
const liveCard    = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications"]' );
const rowsIn      = ( card: Locator ) => card.locator( "tr[data-record-id]" );
const cardsIn     = ( card: Locator ) => card.locator( ":scope > ul > li" );
const pagerIn     = ( card: Locator ) => card.getByRole( "navigation", { name: / pages$/ } );
const statusIn    = ( card: Locator ) => card.getByRole( "status" );
const currentIn   = ( card: Locator ) => pagerIn( card ).locator( '[aria-current="page"]' );
const loadOlderIn = ( card: Locator ) => card.getByRole( "button", { name: "Load older", exact: true } );
const idsOf       = ( rows: Locator ) =>
	rows.evaluateAll( ( elements ) => elements.map( ( element ) => element.getAttribute( "data-record-id" ) ) );
const noteIds     = ( from: number, to: number ) =>
	Array.from(
		{ length: to - from + 1 },
		( _, index ) => `field-note-${ String( from + index ).padStart( 3, "0" ) }`
	);

const pageButton    = ( card: Locator, pageNumber: number ) =>
	pagerIn( card ).getByRole( "button", { name: `Page ${ pageNumber }`, exact: true } );
const NOTIFICATIONS = "**/api/notifications?**";

// Holds the first notifications read that `match` accepts until released;
// other reads pass. The read's own completion is awaited through `settled`.
async function holdRead( page: Page, match: ( url: URL ) => boolean ) {
	let release       = () => {};
	let started       = () => {};
	let settled       = () => {};
	const released    = new Promise<void>( ( resolve ) => {
		release = resolve;
	} );
	const startedRead = new Promise<void>( ( resolve ) => {
		started = resolve;
	} );
	const settledRead = new Promise<void>( ( resolve ) => {
		settled = resolve;
	} );
	let held          = false;
	await page.route( NOTIFICATIONS, async ( route ) => {
		if ( held || !match( new URL( route.request().url() ) ) ) {
			await route.continue();
			return;
		}
		held = true;
		started();
		await released;
		// The page may have cancelled the read meanwhile.
		await route.continue().catch( () => {} );
		settled();
	} );
	return { started: startedRead, settled: settledRead, release };
}

async function openLiveTable( page: Page ) {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	// Background refresh runs only when the test moves the clock.
	await page.clock.install( { time: new Date( "2026-09-29T00:00:00Z" ) } );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await connectLive( page );
	const live = liveCard( page );
	await expect( statusIn( live ) ).toContainText( "50 records shown" );
	return live;
}

const rectOf = ( locator: Locator ) =>
	locator.evaluate( ( element ) => {
		const { x, y, width, height } = element.getBoundingClientRect();
		return { x, y, width, height };
	} );

// Clicks a pager control and checks, with no waiting, that the pager and the
// control stayed where they were and the control kept focus.
async function clickWithoutMoving( nav: Locator, control: Locator ) {
	const navBefore     = await rectOf( nav );
	const controlBefore = await rectOf( control );
	await control.click();
	const navAfter      = await rectOf( nav );
	const controlAfter  = await rectOf( control );
	expect( Math.abs( navAfter.y - navBefore.y ) ).toBeLessThanOrEqual( 1 );
	expect( Math.abs( controlAfter.x - controlBefore.x ) ).toBeLessThanOrEqual( 1 );
	await expect( control ).toBeFocused();
}

test( "records per page pages a table, keeps the pager still, and saves with the view", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	const card = demoCard( page );
	await expect( statusIn( card ) ).toContainText( "12 records shown" );
	await expect( pagerIn( card ) ).toHaveCount( 0 );

	await card.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const editor = card.getByRole( "dialog", { name: "Edit table", exact: true } );
	const field  = editor.getByLabel( "Records per page", { exact: true } );
	await expect( field ).toHaveValue( "50" );
	await expect( field ).toHaveAccessibleDescription( "Shows up to 100 records on each page." );
	await field.fill( "5" );
	await field.press( "Enter" );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );

	const nav = pagerIn( card );
	await expect( nav ).toHaveAccessibleName( "Field notes (demo) pages" );
	await expect( rowsIn( card ) ).toHaveCount( 5 );
	expect( await idsOf( rowsIn( card ) ) ).toEqual( noteIds( 1, 5 ) );
	await expect( statusIn( card ) ).toHaveText( "Showing 1–5 of 12 records · 10 rows visible" );
	await expect( card ).toHaveAttribute( "data-fetch-limit", "50" );

	// The browser's own scroll anchoring is off, so only the page's correction
	// can keep the pager still when the short last page shrinks the table.
	await page.evaluate( () => {
		for ( const element of [ document.documentElement, document.body ] ) {
			element.style.setProperty( "overflow-anchor", "none" );
		}
	} );
	await nav.scrollIntoViewIfNeeded();
	await page.evaluate( () => window.scrollBy( 0, 300 ) );
	const next = nav.getByRole( "button", { name: "Next page", exact: true } );
	await clickWithoutMoving( nav, next );
	expect( await idsOf( rowsIn( card ) ) ).toEqual( noteIds( 6, 10 ) );
	await expect( statusIn( card ) ).toHaveText( "Showing 6–10 of 12 records · 10 rows visible" );
	await clickWithoutMoving( nav, nav.getByRole( "button", { name: "Page 3", exact: true } ) );
	expect( await idsOf( rowsIn( card ) ) ).toEqual( noteIds( 11, 12 ) );
	await expect( next ).toHaveAttribute( "aria-disabled", "true" );

	// A new page size starts again at page 1, and out-of-range values clamp.
	await setPageSize( card, "0" );
	await expect( statusIn( card ) ).toHaveText( "Showing 1–1 of 12 records · 10 rows visible" );
	await expect( currentIn( card ) ).toHaveAccessibleName( "Page 1" );
	await expect( pagerIn( card ).getByRole( "button", { name: "Page 12", exact: true } ) ).toBeVisible();
	await setPageSize( card, "101" );
	await expect( statusIn( card ) ).toHaveText( "12 records shown · 10 rows visible" );
	await expect( pagerIn( card ) ).toHaveCount( 0 );

	await setPageSize( card, "4" );
	await pagerIn( card ).getByRole( "button", { name: "Page 2", exact: true } ).click();
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await page.reload();
	// The page size is saved; the current page is not.
	await expect( currentIn( card ) ).toHaveAccessibleName( "Page 1" );
	await expect( rowsIn( card ) ).toHaveCount( 4 );
	await expect( statusIn( card ) ).toHaveText( "Showing 1–4 of 12 records · 10 rows visible" );
} );

test( "phones list only the current page and the cards follow it", async ( { page } ) => {
	await page.setViewportSize( { width: 375, height: 812 } );
	await page.goto( "/" );
	const card = demoCard( page );
	await expect( statusIn( card ) ).toContainText( "12 records shown" );
	await setPageSize( card, "5" );
	await expect( cardsIn( card ) ).toHaveCount( 5 );
	await expect( pagerIn( card ).getByRole( "button", { name: /^Page \d+$/ } ) ).toHaveCount( 1 );
	await expect( pagerIn( card ).getByText( "of 3", { exact: true } ) ).toBeVisible();
	await pagerIn( card ).getByRole( "button", { name: "Next page", exact: true } ).click();
	await expect( currentIn( card ) ).toHaveAccessibleName( "Page 2" );
	await expect( cardsIn( card ) ).toHaveCount( 5 );
	// Field note 6 is the first record on page 2.
	await expect( cardsIn( card ).first() ).toContainText( "Orchard lane audit" );
	await expect.poll( () => page.evaluate( () => document.documentElement.scrollWidth ) ).toBe( 375 );
} );

test( "live tables page their loaded records and Load older shows the first new page", async ( { page } ) => {
	await page.request.post( "http://127.0.0.1:3100/__test/reset" );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	await connectLive( page );
	const live = liveCard( page );
	await expect( statusIn( live ) ).toContainText( "50 records shown" );
	await expect( pagerIn( live ) ).toHaveCount( 0 );

	// The 53 fixture records: Load older adds 3, which start page 2.
	await loadOlderIn( live ).focus();
	await page.keyboard.press( "Enter" );
	await expect( statusIn( live ) ).toContainText( "Showing 51–53 of 53 records" );
	await expect( rowsIn( live ) ).toHaveCount( 3 );
	await expect( loadOlderIn( live ) ).toHaveCount( 0 );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 2" );
	await expect( currentIn( live ) ).toBeFocused();
	await expect( live ).toContainText( "Auto-refresh paused while viewing older records" );

	// Refresh returns to the newest 50. Load older is offered on the last page
	// only, and here the 3 it adds fill out that same page.
	await setPageSize( live, "20" );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 1" );
	await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( statusIn( live ) ).toContainText( "Table refreshed · Showing 1–20 of 50 records" );
	await expect( loadOlderIn( live ) ).toHaveCount( 0 );
	await pagerIn( live ).getByRole( "button", { name: "Page 3", exact: true } ).click();
	await expect( statusIn( live ) ).toHaveText( "Showing 41–50 of 50 records · 10 rows visible" );
	await loadOlderIn( live ).click();
	await expect( statusIn( live ) ).toContainText( "Showing 41–53 of 53 records" );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 3" );
	await expect( currentIn( live ) ).toBeFocused();

	// A page size above 50 asks the source for a whole page at once.
	await setPageSize( live, "100" );
	const read = page.waitForRequest( /\/api\/notifications\?.*limit=100/ );
	await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await read;
	await expect( statusIn( live ) ).toContainText( "53 records shown" );
	await expect( loadOlderIn( live ) ).toHaveCount( 0 );
} );

test( "auto-refresh waits on later pages, even mid-read, and resumes on page 1", async ( { page } ) => {
	const live    = await openLiveTable( page );
	await setPageSize( live, "20" );
	await pageButton( live, 2 ).click();
	await expect( live ).toContainText( "Auto-refresh paused while viewing a later page" );
	const pageTwo = await idsOf( rowsIn( live ) );
	let reads     = 0;
	await page.route( NOTIFICATIONS, ( route ) => {
		reads += 1;
		return route.continue();
	} );
	await page.request.post( "http://127.0.0.1:3100/__test/add", {
		data: { title: "Later page arrival", receivedAt: "2026-09-29T00:00:01Z" },
	} );
	await page.clock.fastForward( "00:01:00" );
	expect( reads ).toBe( 0 );
	expect( await idsOf( rowsIn( live ) ) ).toEqual( pageTwo );

	// Back on page 1 the overdue refresh runs at once.
	await pageButton( live, 1 ).click();
	await page.clock.fastForward( "00:00:01" );
	await expect( live ).toContainText( "Later page arrival" );
	await expect( live ).toContainText( "Auto-refresh every 30 seconds" );
	await page.unroute( NOTIFICATIONS );

	// A background read already under way when the reader leaves page 1 is
	// cancelled, so its records never shift the later page.
	await pageButton( live, 2 ).click();
	const shiftedPageTwo = await idsOf( rowsIn( live ) );
	await pageButton( live, 1 ).click();
	const hold           = await holdRead( page, () => true );
	await page.request.post( "http://127.0.0.1:3100/__test/add", {
		data: { title: "Mid-read arrival", receivedAt: "2026-09-29T00:00:02Z" },
	} );
	await page.clock.fastForward( "00:00:30" );
	await hold.started;
	await pageButton( live, 2 ).click();
	hold.release();
	await hold.settled;
	await expect( live ).toContainText( "Auto-refresh paused while viewing a later page" );
	expect( await idsOf( rowsIn( live ) ) ).toEqual( shiftedPageTwo );
	await expect( live ).not.toContainText( "Mid-read arrival" );
	await expect( live.getByRole( "alert" ) ).toHaveCount( 0 );
} );

test( "going from page 2 to 3 cancels a pending head refresh", async ( { page } ) => {
	const live      = await openLiveTable( page );
	await setPageSize( live, "20" );
	await pageButton( live, 3 ).click();
	const pageThree = await idsOf( rowsIn( live ) );
	await pageButton( live, 2 ).click();
	await page.request.post( "http://127.0.0.1:3100/__test/add", {
		data: { title: "Arrival while reading", receivedAt: "2026-09-29T00:00:01Z" },
	} );
	const hold      = await holdRead( page, () => true );
	await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await hold.started;
	await pageButton( live, 3 ).click();
	hold.release();
	await hold.settled;
	await expect( statusIn( live ) ).toHaveText( /^Showing 41–50 of 50 records/ );
	expect( await idsOf( rowsIn( live ) ) ).toEqual( pageThree );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 3" );
} );

test( "choosing a page or changing what is paged while Load older reads cancels its jump", async ( {
	page,
} ) => {
	const live = await openLiveTable( page );
	await setPageSize( live, "20" );
	await pageButton( live, 3 ).click();
	let hold   = await holdRead( page, ( url ) => url.searchParams.has( "before" ) );
	await loadOlderIn( live ).click();
	await hold.started;
	await pageButton( live, 1 ).click();
	hold.release();
	await hold.settled;
	// The fetched records are kept; the reader stays where they went.
	await expect( statusIn( live ) ).toContainText( "Showing 1–20 of 53 records" );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 1" );
	await expect( currentIn( live ) ).toBeFocused();
	await page.unroute( NOTIFICATIONS );

	// Refresh returns to the newest 50, so Load older is back on page 3.
	await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( statusIn( live ) ).toContainText( "Table refreshed · Showing 1–20 of 50 records" );
	await pageButton( live, 3 ).click();
	hold = await holdRead( page, ( url ) => url.searchParams.has( "before" ) );
	await loadOlderIn( live ).click();
	await hold.started;
	await setPageSize( live, "10" );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 1" );
	hold.release();
	await hold.settled;
	await expect( statusIn( live ) ).toContainText( "Showing 1–10 of 53 records" );
	await expect( currentIn( live ) ).toHaveAccessibleName( "Page 1" );
} );

test( "focus falls back to Refresh table when Load older and the pager are gone, and stays where the user moved it", async ( {
	page,
} ) => {
	const live = await openLiveTable( page );
	// 50 loaded with room for 100 on a page: one page, no pager.
	await setPageSize( live, "100" );
	await expect( pagerIn( live ) ).toHaveCount( 0 );
	await loadOlderIn( live ).focus();
	await page.keyboard.press( "Enter" );
	await expect( statusIn( live ) ).toContainText( "53 records shown" );
	await expect( loadOlderIn( live ) ).toHaveCount( 0 );
	await expect( pagerIn( live ) ).toHaveCount( 0 );
	await expect( live.getByRole( "button", { name: "Refresh table", exact: true } ) ).toBeFocused();

	// Back to pages of 50 so Load older returns after a refresh.
	await setPageSize( live, "50" );
	await live.getByRole( "button", { name: "Refresh table", exact: true } ).click();
	await expect( statusIn( live ) ).toContainText( "Table refreshed · 50 records shown" );
	const hold      = await holdRead( page, ( url ) => url.searchParams.has( "before" ) );
	await loadOlderIn( live ).focus();
	await page.keyboard.press( "Enter" );
	await hold.started;
	const editTable = live.getByRole( "button", { name: "Edit table", exact: true } );
	await editTable.focus();
	hold.release();
	await hold.settled;
	await expect( statusIn( live ) ).toContainText( "Showing 51–53 of 53 records" );
	await expect( editTable ).toBeFocused();
} );
