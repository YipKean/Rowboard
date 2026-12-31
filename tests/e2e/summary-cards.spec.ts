import type { SummaryCard } from "@/lib/cards/summaryCards";
import type { DashboardViewItem } from "@/lib/dashboard/contracts";
import { test, expect, type Page } from "@playwright/test";
import { resetServerData, serverOrigin, signInAs } from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

const fixture = "http://127.0.0.1:3100/__test/";
const key     = "general-data-dashboard.view-config.v1";

async function addReceipt( page: Page, amount: string, direction = "debit", currency = "MYR" ) {
	const response = await page.request.post( fixture + "add", {
		data: {
			receivedAt: "2026-12-29T03:00:00Z",
			processed: { state: "completed", kind: "transaction", amount, direction, currency },
		},
	} );
	expect( response.ok() ).toBeTruthy();
}

async function connected( page: Page ) {
	await page.route( "**/api/sources", ( route ) =>
		route.fulfill( { json: { sources: [], receivedOrder: [ "configured-notification-receiver" ] } } )
	);
	await page.clock.install( { time: new Date( "2026-12-29T04:00:00Z" ) } );
	await page.request.post( fixture + "reset" );
	await addReceipt( page, "80.00" );
	await addReceipt( page, "45.00", "credit" );
	await page.goto( "/" );
	await page
		.locator( 'section[data-dataset-id="notifications"]' )
		.getByRole( "button", { name: "Connect live source", exact: true } )
		.first()
		.click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
	await addFromMenu( page, "Summary card" );
	await expect( page.locator( "[data-card-id]" ).first() ).toContainText( /RM\s*80\.00/ );
}

test( "gross paid survives save and keyboard cancel, phone widths and live updates", async ( { page } ) => {
	test.setTimeout( 90000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await connected( page );
	const card   = page.locator( "[data-card-id]" ).first();
	const opener = page.getByRole( "button", { name: /Edit.*Total spent/i } );
	await expect( opener ).toBeVisible();
	await opener.focus();
	await page.keyboard.press( "Enter" );
	await expect( page.getByRole( "dialog" ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( opener ).toBeFocused();
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect
		.poll( () =>
			page.evaluate(
				( key ) => JSON.parse( localStorage.getItem( key ) ?? "null" )?.views[ 0 ].items.at( -1 )?.kind,
				key
			)
		)
		.toBe( "cards" );
	const before = await page.evaluate( ( key ) => localStorage.getItem( key ), key );
	for ( const width of [ 360, 390, 1280 ] ) {
		await page.setViewportSize( { width, height: 850 } );
		await expect( card ).toBeVisible();
		expect( await page.evaluate( () => document.documentElement.scrollWidth <= innerWidth ) ).toBe( true );
	}
	await addReceipt( page, "5.00" );
	await page.clock.fastForward( 31000 );
	await expect( card ).toContainText( /RM\s*85\.00/ );
	let attempts = 0;
	await page.route( "**/api/notifications?**", async ( route ) => {
		const url = new URL( route.request().url() );
		if ( url.searchParams.get( "limit" ) === "100" ) {
			attempts++;
			await route.fulfill( { status: 503, json: { error: "Synthetic outage" } } );
		} else {
			await route.continue();
		}
	} );
	await page.clock.fastForward( 31000 );
	await expect( card ).toContainText( "Refresh failed" );
	await expect( card ).toContainText( /RM\s*85\.00/ );
	expect( attempts ).toBe( 1 );
	await page.unroute( "**/api/notifications?**" );
	await page.getByRole( "button", { name: /^Retry Notifications/ } ).click();
	await expect( card ).not.toContainText( "Refresh failed" );
	expect( await page.evaluate( ( key ) => localStorage.getItem( key ), key ) ).toEqual( before );
	await page.reload();
	await expect( card ).toContainText( "Total spent" );
} );

test( "a server saved row opens on a second device and older writers cannot replace it", async ( {
	browser,
} ) => {
	await resetServerData();
	const first  = await browser.newContext( { baseURL: serverOrigin } );
	const second = await browser.newContext( { baseURL: serverOrigin } );
	try {
		await signInAs( first.request );
		await signInAs( second.request, "viewer" );
		const page                 = await first.newPage();
		await page.goto( "/" );
		await addFromMenu( page, "Summary card" );
		await expect( page.locator( "[data-card-id]" ) ).toContainText( "Total spent" );
		const saved                = page.waitForResponse(
			( response ) =>
				response.url().endsWith( "/api/views" ) &&
				response.request().method() === "PUT" &&
				response.ok()
		);
		await page.getByRole( "button", { name: "Save view", exact: true } ).click();
		await saved;
		const peer                 = await second.newPage();
		await peer.goto( "/" );
		await expect( peer.locator( "[data-card-id]" ) ).toContainText( "Total spent" );
		const { revision, config } = await ( await first.request.get( "/api/views" ) ).json();
		const fallback             = structuredClone( config );
		fallback.views[ 0 ].items.pop();
		for ( const header of [ "", "4", "5" ] ) {
			const refused = await first.request.put( "/api/views", {
				headers: header ? { "X-View-Format": header } : {},
				data: { baseRevision: revision, config: fallback },
			} );
			expect( refused.status() ).toBe( 409 );
			expect( ( await refused.json() ).updateRequired ).toBe( true );
		}
		const denied               = await second.request.put( "/api/views", {
			headers: { "X-View-Format": "6" },
			data: { baseRevision: revision, config: fallback },
		} );
		expect( denied.status() ).toBe( 403 );
		expect( ( await ( await first.request.get( "/api/views" ) ).json() ).config ).toEqual( config );
	} finally {
		await first.close();
		await second.close();
	}
} );
test( "one through five cards, edit, move and remove with focus at phone width", async ( { page } ) => {
	test.setTimeout( 90000 );
	await page.setViewportSize( { width: 390, height: 844 } );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await connected( page );
	const row     = page.locator( "[data-cards-id]" );
	const cards   = row.locator( "[data-card-id]" );
	const add     = row.getByRole( "button", { name: "Add card", exact: true } );
	const dialog  = page.getByRole( "dialog" );
	for ( let index = 2; index <= 5; index++ ) {
		// The toolbar menu stays outside the row and adds to it.
		if ( index === 5 ) {
			await addFromMenu( page, "Summary card" );
		} else {
			await add.click();
		}
		await dialog.getByLabel( "Card name" ).fill( "Card " + index );
		if ( index === 2 ) {
			await dialog.getByRole( "button", { name: /^Measure:/ } ).click();
			await dialog.getByRole( "menuitemradio", { name: "Money in", exact: true } ).click();
			await expect( dialog ).toContainText( /RM\s*45\.00/ );
		}
		await dialog.getByRole( "button", { name: "Add card", exact: true } ).click();
		await expect( cards ).toHaveCount( index );
	}
	await expect( add ).toHaveCount( 0 );
	// The menu is still there for charts and tables, so focus returns to it.
	const toolbar = page.getByRole( "button", { name: "Add", exact: true } );
	await expect( toolbar ).toBeFocused();
	await toolbar.click();
	await expect( page.getByRole( "menuitem", { name: "Summary card" } ) ).toBeDisabled();
	await page.keyboard.press( "Escape" );
	await expect( cards.nth( 1 ) ).toContainText( /RM\s*45\.00/ );
	await expect( cards.nth( 2 ) ).toContainText( /RM\s*80\.00/ );
	for ( const width of [ 360, 390, 1280 ] ) {
		await page.setViewportSize( { width, height: 850 } );
		await expect
			.poll( () => page.evaluate( () => document.documentElement.scrollWidth <= innerWidth ) )
			.toBe( true );
		expect(
			await cards.evaluateAll( ( elements ) =>
				elements.every( ( element ) => element.scrollWidth <= element.clientWidth + 1 )
			)
		).toBe( true );
	}
	await page.setViewportSize( { width: 390, height: 844 } );
	await cards.nth( 1 ).click();
	await expect( dialog.getByRole( "button", { name: /^Move/ } ) ).toHaveCount( 0 );
	await dialog.getByLabel( "Card name" ).fill( "Money received" );
	await dialog.getByRole( "button", { name: "Save card" } ).click();
	await cards.nth( 1 ).dragTo( cards.first() );
	await expect( cards.first() ).toContainText( "Money received" );
	await cards.first().click();
	page.once( "dialog", ( prompt ) => prompt.accept() );
	await dialog.getByRole( "button", { name: "Remove card" } ).click();
	await expect( cards ).toHaveCount( 4 );
	await expect( add ).toBeVisible();
	await expect( cards.first() ).toBeFocused();
} );

test( "cards-only refresh separates currencies and protects the sole item", async ( { page } ) => {
	test.setTimeout( 90000 );
	await page.addInitScript( () => Object.defineProperty( Intl, "supportedValuesOf", { value: undefined } ) );
	await connected( page );
	const row    = page.locator( "[data-cards-id]" );
	const card   = row.locator( "[data-card-id]" );
	await expect( row.getByRole( "button", { name: /^Move Summary cards/ } ) ).toHaveCount( 0 );
	const tables = page.locator( "section[data-dataset-id]" );
	for ( let n = await tables.count(); n > 0; n-- ) {
		const table = tables.last();
		await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
		page.once( "dialog", ( prompt ) => prompt.accept() );
		await table.getByRole( "button", { name: "Remove table", exact: true } ).click();
		await expect( tables ).toHaveCount( n - 1 );
	}
	await expect( row.getByRole( "button", { name: "Remove row" } ) ).toHaveCount( 0 );
	await card.click();
	const dialog = page.getByRole( "dialog" );
	await expect( dialog.getByRole( "button", { name: "Remove card" } ) ).toHaveCount( 0 );
	await dialog.getByLabel( "Card name" ).fill( "All spending across personal categories" );
	await dialog.getByRole( "button", { name: "Save card" } ).click();
	await expect( card ).toContainText( "All spending across personal categories" );
	await page.setViewportSize( { width: 360, height: 800 } );
	await addReceipt( page, "12265.67" );
	await addReceipt( page, "30.00", "debit", "SGD" );
	await addReceipt( page, "900.00", "debit", "ZZZ" );
	await page.clock.fastForward( 31000 );
	await expect( card ).toContainText( /RM\s*12,345\.67/ );
	await expect( card ).toContainText( /30\.00 not added/ );
	await expect( card ).toContainText( "1 record not counted" );
	expect( await card.locator( "strong" ).evaluate( ( el ) => el.scrollWidth <= el.clientWidth ) ).toBe( true );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();
	await page.reload();
	await expect( tables ).toHaveCount( 0 );
	await expect( card ).toContainText( "All spending across personal categories" );
} );

function monthCard( fieldId: "postedAt" | "receivedAt" ): SummaryCard {
	return {
		id: fieldId,
		name: fieldId === "postedAt" ? "Posted this month" : "Received this month",
		datasetId: "notifications",
		measure: { calc: "sum", fieldId: "processedAmount" },
		money: "out",
		filters: [ { fieldId, operator: "thisMonth" } ],
	};
}

function receipt( receiptId: string, receivedAt: string, amount: string, postedAt = receivedAt ) {
	return {
		receiptId,
		receivedAt,
		postedAt: Date.parse( postedAt ),
		appName: "Synthetic bank",
		processed: { state: "completed", kind: "transaction", amount, direction: "debit", currency: "MYR" },
	};
}

async function openCards( page: Page, cards: SummaryCard[], otherItems: DashboardViewItem[] = [] ) {
	await page.route( "**/api/sources", ( route ) =>
		route.fulfill( { json: { sources: [], receivedOrder: [ "configured-notification-receiver" ] } } )
	);
	const items: DashboardViewItem[] = [
		{ kind: "cards", id: "cards", title: "Reading checks", span: "full", cards },
		...otherItems,
	];
	await page.addInitScript(
		( { key, items } ) => {
			const views = [ { id: "reads", name: "Reading checks", items } ];
			localStorage.setItem( key, JSON.stringify( { version: 1, activeViewId: "reads", views } ) );
			localStorage.setItem( "general-data-dashboard.time-zone.v1", "Asia/Kuala_Lumpur" );
		},
		{ key, items }
	);
	await page.goto( "/" );
	await page
		.locator( '[data-cards-id="cards"]' )
		.getByRole( "button", { name: /^Connect Notifications/ } )
		.click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
}

const january  = "2027-01-01T04:00:00Z";
const december = "2026-12-31T15:59:00Z";

for ( const cap of [ 1000, 5000 ] ) {
	test( `summary card keeps its ${ cap } record coverage warning after two background refreshes`, async ( {
		page,
	} ) => {
		await page.clock.install( { time: new Date( "2027-01-02T04:00:00Z" ) } );
		const card    = monthCard( "postedAt" );
		if ( cap === 1000 ) {
			card.filters = [];
		}
		const rows    = Array.from( { length: cap }, ( _, i ) => receipt( String( cap - i ), january, "1" ) );
		await page.route( "**/api/notifications?**", ( route ) => {
			const query  = new URL( route.request().url() ).searchParams;
			const cursor = query.get( "before" );
			const start  = cursor ? rows.findIndex( ( row ) => row.receiptId === cursor ) + 1 : 0;
			const end    = start + Number( query.get( "limit" ) );
			const items  = rows.slice( start, end );
			return route.fulfill( {
				json: { items, nextCursor: end < rows.length ? items.at( -1 )?.receiptId : null },
			} );
		} );
		await openCards( page, [ card ] );
		const item    = page.locator( '[data-card-id="postedAt"]' );
		const warning = cap === 1000 ? "Newest 1,000 records" : "Only since 1 Jan";
		await expect( item.locator( "strong" ) ).toHaveText( "RM " + cap.toLocaleString( "en" ) + ".00" );
		await expect( item ).not.toContainText( warning );
		rows.unshift( receipt( "new", january, "2" ) );
		for ( const amount of [ 2, 3 ] ) {
			rows[ 0 ].processed.amount = String( amount );
			await page.clock.fastForward( 31000 );
			await expect( item.locator( "strong" ) ).toHaveText(
				"RM " + ( cap + amount - 1 ).toLocaleString( "en" ) + ".00"
			);
			await expect( item ).toContainText( warning );
		}
	} );
}

for ( const ordered of [ true, false ] ) {
	test( `shared Received chart and two cards with ${ ordered ? "valid" : "contradicted" } receipt ordering`, async ( {
		page,
	} ) => {
		await page.clock.install( { time: new Date( "2027-01-02T04:00:00Z" ) } );
		const received                 = monthCard( "receivedAt" );
		const posted                   = monthCard( "postedAt" );
		const chart: DashboardViewItem = {
			kind: "chart",
			id: "received-chart",
			title: "Received chart",
			span: "full",
			config: {
				mode: "summary",
				group: { fieldId: "appName" },
				groupAxis: "x",
				datasetId: "notifications",
				filters: received.filters,
				measure: { calc: "sum", fieldId: "processedAmount" },
			},
		};
		let pages                      = 0;
		await page.route( "**/api/notifications?**", ( route ) => {
			pages++;
			const next  = new URL( route.request().url() ).searchParams.has( "before" );
			const items = next
				? [ receipt( "three", ordered ? december : january, "4", january ) ]
				: [ receipt( "one", january, "12" ), receipt( "two", december, "1" ) ];
			return route.fulfill( { json: { items, nextCursor: next ? null : "older" } } );
		} );
		await openCards( page, [ received, posted ], [ chart ] );
		const receivedCard             = page.locator( '[data-card-id="receivedAt"]' );
		const postedCard               = page.locator( '[data-card-id="postedAt"]' );
		const panel                    = page.locator( '[data-chart-id="received-chart"]' );
		await expect( postedCard.locator( "strong" ) ).toHaveText( "RM 16.00" );
		await expect( postedCard ).not.toContainText( "Partial" );
		await expect( receivedCard.locator( "strong" ) ).toHaveText( ordered ? "RM 12.00" : "RM 16.00" );
		await expect( panel ).toContainText( ordered ? "1 record" : "2 records" );
		await expect( panel.locator( "[data-chart-partial]" ) ).toHaveCount( ordered ? 0 : 1 );
		if ( ordered ) {
			await expect( receivedCard ).not.toContainText( "Partial" );
		} else {
			await expect( receivedCard ).toContainText( "Partial" );
		}
		expect( pages ).toBe( 2 );
	} );
}

for ( const shared of [ false, true ] ) {
	test( `${ shared ? "shared" : "Posted-only" } monthly cards recover automatically after a Kuala Lumpur rollover outage`, async ( {
		page,
	} ) => {
		await page.clock.install( { time: new Date( "2026-12-31T15:58:00Z" ) } );
		let failed  = false;
		let items   = [ receipt( "dec", december, "85" ) ];
		await page.route( "**/api/notifications?**", ( route ) =>
			failed
				? route.fulfill( { status: 503, json: { error: "Synthetic outage" } } )
				: route.fulfill( { json: { items, nextCursor: null } } )
		);
		await openCards(
			page,
			shared ? [ monthCard( "postedAt" ), monthCard( "receivedAt" ) ] : [ monthCard( "postedAt" ) ]
		);
		const cards = page.locator( "[data-card-id]" );
		await expect( cards.locator( "strong" ) ).toHaveText( Array( shared ? 2 : 1 ).fill( "RM 85.00" ) );
		failed      = true;
		await page.clock.fastForward( 125000 );
		await expect( cards.getByText( /^Could not load records/ ) ).toHaveCount( shared ? 2 : 1 );
		await expect( cards.locator( "strong" ) ).toHaveCount( 0 );
		failed      = false;
		items       = [ receipt( "jan", "2026-12-31T16:00:03Z", "22" ), ...items ];
		await page.clock.fastForward( 31000 );
		await expect( cards.locator( "strong" ) ).toHaveText( Array( shared ? 2 : 1 ).fill( "RM 22.00" ) );
	} );
}

test( "signed Net and Out averages round half cents symmetrically on the dashboard", async ( { page } ) => {
	const net: SummaryCard = {
		...monthCard( "postedAt" ),
		filters: [],
		measure: { calc: "average", fieldId: "processedAmount" },
		money: "net",
	};
	const out: SummaryCard = { ...net, id: "out", name: "Money out", money: "out" };
	await page.route( "**/api/notifications?**", ( route ) =>
		route.fulfill( {
			json: {
				items: [ receipt( "one", january, "1.13" ), receipt( "two", january, "1.14" ) ],
				nextCursor: null,
			},
		} )
	);
	await openCards( page, [ net, out ] );
	await expect( page.locator( '[data-card-id="postedAt"] strong' ) ).toHaveText( "-RM 1.14" );
	await expect( page.locator( '[data-card-id="out"] strong' ) ).toHaveText( "RM 1.14" );
} );
