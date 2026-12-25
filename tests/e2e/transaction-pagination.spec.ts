import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
	createDefaultState,
	MAX_ADDED_TRANSACTIONS,
	restoreState,
	STORAGE_KEY,
	TRANSACTIONS,
} from "../../src/app/prototypes/transaction-review/model";
import type { PreFilter } from "../../src/app/prototypes/transaction-review/preFilters";
import {
	DEFAULT_PAGE_SIZE,
	MAX_PAGE_SIZE,
	MIN_PAGE_SIZE,
	tableItems,
} from "../../src/app/prototypes/transaction-review/tableLayouts";

const SEEDED = TRANSACTIONS.length;

const desktopRows   = ( page: Page ) =>
	page.locator( 'table[aria-label="Daily review transactions"] tbody tr[data-transaction-id]' );
const mobileCards   = ( page: Page ) => page.locator( "[data-mobile-record-id]" );
const panels        = ( page: Page ) => page.locator( "[data-table-id]" );
const rowsIn        = ( panel: Locator ) => panel.locator( "tbody tr[data-transaction-id]" );
// The visible count is plain text; only the hidden region announces pages.
const footerCount   = ( scope: Page | Locator ) => scope.locator( "footer span" ).filter( { hasText: /^Showing / } );
const liveIn        = ( panel: Locator ) => panel.locator( "[data-page-announcement]" );
const pagerIn       = ( scope: Page | Locator ) => scope.getByRole( "navigation", { name: / pages$/ } );
const stepButton    = ( scope: Page | Locator, label: "Previous page" | "Next page" ) =>
	pagerIn( scope ).getByRole( "button", { name: label, exact: true } );
const numberButton  = ( scope: Page | Locator, pageNumber: number ) =>
	pagerIn( scope ).getByRole( "button", { name: `Page ${ pageNumber }`, exact: true } );
const pageLabels    = ( scope: Page | Locator ) => pagerIn( scope ).locator( "li" ).allInnerTexts();
// The current page; selecting it opens a field to type a page.
const currentButton = ( scope: Page | Locator ) => pagerIn( scope ).locator( '[aria-current="page"]' );
const pageField     = ( scope: Page | Locator ) => pagerIn( scope ).getByLabel( "Go to page", { exact: true } );
async function expectCurrent( scope: Page | Locator, pageNumber: number, count?: number ) {
	await expect( currentButton( scope ) ).toBeVisible();
	await expect( currentButton( scope ) ).toHaveAccessibleName( `Page ${ pageNumber }` );
	if ( count !== undefined ) {
		await expect( pagerIn( scope ).getByText( `of ${ count }`, { exact: true } ) ).toBeVisible();
	}
}
const idsOf         = ( records: Locator, attribute = "data-transaction-id" ) =>
	records.evaluateAll( ( elements, name ) => elements.map( ( element ) => element.getAttribute( name ) ), attribute );
const rangeText     = ( from: number, to: number, matching: number, total: number ) =>
	`Showing ${ from }–${ to } of ${ matching } matching · ${ total } demo transactions`;

// The starter transactions followed by the added samples, in table order.
const recordIds = ( added: number ) => [
	...TRANSACTIONS.map( ( transaction ) => transaction.id ),
	...Array.from( { length: added }, ( _, index ) => `added-${ index + 1 }` ),
];

// With the browser's scroll anchoring off, only the page's own correction can
// keep the pager still; with it on, the two must not fight each other. This is
// set through the style object because inline style tags may be blocked.
const turnOffScrollAnchoring = ( page: Page ) =>
	page.evaluate( () => {
		// On the body as well: that leaves every element out as an anchor.
		for ( const element of [ document.documentElement, document.body ] ) {
			element.style.setProperty( "overflow-anchor", "none" );
		}
	} );

const rectOf = ( locator: Locator ) =>
	locator.evaluate( ( element ) => {
		const { x, y, width, height } = element.getBoundingClientRect();
		return { x, y, width, height };
	} );
type Rect    = Awaited<ReturnType<typeof rectOf>>;

function expectSameRect( after: Rect, before: Rect, what: string ) {
	for ( const key of [ "x", "y", "width", "height" ] as const ) {
		expect( Math.abs( after[ key ] - before[ key ] ), `${ what } ${ key }` ).toBeLessThanOrEqual( 1 );
	}
}

// Scrolls so the element's top edge sits `top` pixels below the viewport top.
async function placeAt( nav: Locator, top: number ) {
	await nav.evaluate( ( element, wanted ) => {
		window.scrollBy( { top: element.getBoundingClientRect().top - wanted, behavior: "instant" } );
	}, top );
	expect( Math.abs( ( await rectOf( nav ) ).y - top ) ).toBeLessThanOrEqual( 1 );
}

// Clicks a pager control, then checks the pager and the control are exactly
// where they were in the viewport and the control still has focus. The reading
// follows the click directly, with no waiting, so a late correction would fail.
async function clickWithoutMoving( page: Page, nav: Locator, control: Locator, label: string ) {
	const navBefore     = await rectOf( nav );
	const controlBefore = await rectOf( control );
	const scrollBefore  = await page.evaluate( () => window.scrollY );
	await control.click();
	const navAfter      = await rectOf( nav );
	const controlAfter  = await rectOf( control );
	const scrollAfter   = await page.evaluate( () => window.scrollY );
	console.log(
		`${ label }: pager top ${ navBefore.y.toFixed( 1 ) } -> ${ navAfter.y.toFixed( 1 ) }, scrollY ${ scrollBefore.toFixed( 0 ) } -> ${ scrollAfter.toFixed( 0 ) }`
	);
	expect( Math.abs( navAfter.y - navBefore.y ), `${ label }: pager top` ).toBeLessThanOrEqual( 1 );
	expectSameRect( controlAfter, controlBefore, `${ label }: control` );
	await expect( control ).toBeFocused();
}

async function openPrototype( page: Page ) {
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
}

// Every added sample costs 4.25, which no starter transaction does, so an
// amount condition selects the samples alone.
const sampleAmount                 = { fieldId: "amount", operator: "<=", value: 5 } as const;
const samplesFilter: PreFilter     = {
	id: "page-samples",
	label: "Page samples",
	enabled: true,
	conditions: [ sampleAmount ],
};
const openSamplesFilter: PreFilter = {
	id: "open-samples",
	label: "Open samples",
	enabled: true,
	conditions: [ sampleAmount, { fieldId: "status", operator: "in", values: [ "Uncategorised" ] } ],
};
const nothingFilter: PreFilter     = {
	id: "nothing",
	label: "Nothing",
	enabled: true,
	conditions: [ { fieldId: "amount", operator: ">", value: 1000 } ],
};

// Seeds browser storage the way the maximum-sample test does, so the page
// restores it through its normal path.
async function seedSamples(
	page: Page,
	count: number,
	options: { pageSize?: number; preFilters?: PreFilter[] } = {}
) {
	const state             = createDefaultState();
	state.addedTransactions = Array.from( { length: count }, ( _, index ) => ( {
		id: `added-${ index + 1 }`,
		merchant: `Page sample ${ index + 1 }`,
		amount: 4.25,
		date: "2026-10-12",
		automaticCategory: null,
		suggestion: null,
	} ) );
	if ( options.pageSize !== undefined ) {
		tableItems( state.viewLayouts.daily )[ 0 ].pageSize = options.pageSize;
	}
	state.preFilters.daily  = [ ...state.preFilters.daily, ...( options.preFilters ?? [] ) ];
	const seed              = restoreState( JSON.stringify( state ) );
	await page.addInitScript(
		( { key, value } ) => {
			if ( localStorage.getItem( key ) === null ) {
				localStorage.setItem( key, JSON.stringify( value ) );
			}
		},
		{ key: STORAGE_KEY, value: seed }
	);
}

async function addSamples( page: Page, count: number, existing = 0 ) {
	const settings = page.locator( "details[data-prototype-settings]" );
	if ( !( await settings.evaluate( ( element ) => ( element as HTMLDetailsElement ).open ) ) ) {
		await settings.getByText( "Fields and sample controls", { exact: true } ).click();
	}
	const add      = settings.getByRole( "button", { name: "Add demo transaction", exact: true } );
	for ( let index = 0; index < count; index += 1 ) {
		await add.click();
	}
	await expect( settings ).toContainText(
		`${ existing + count }/${ MAX_ADDED_TRANSACTIONS } sample transactions added`
	);
}

async function openEditTable( page: Page, panel?: Locator ) {
	await ( panel ?? page ).getByRole( "button", { name: "Edit table", exact: true } ).click();
	return page.getByRole( "dialog", { name: "Edit table", exact: true } );
}

async function commitRecordsPerPage( dialog: Locator, value: string ) {
	const input = dialog.getByLabel( "Records per page", { exact: true } );
	await input.fill( value );
	await input.press( "Enter" );
	return input;
}

async function closeEditTable( dialog: Locator ) {
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( dialog ).toHaveCount( 0 );
}

async function setRecordsPerPage( page: Page, panel: Locator, value: string ) {
	const dialog = await openEditTable( page, panel );
	await commitRecordsPerPage( dialog, value );
	await closeEditTable( dialog );
}

async function savedPageSizes( page: Page ) {
	return page.evaluate( ( key ) => {
		const raw = localStorage.getItem( key );
		return raw
			? ( JSON.parse( raw ) as ReturnType<typeof createDefaultState> ).viewLayouts.daily.items.flatMap(
					( item ) => ( item.kind === "table" ? [ item.pageSize ?? null ] : [] )
				)
			: null;
	}, STORAGE_KEY );
}

async function chooseCategory( page: Page, transactionId: string, merchant: string, category: string ) {
	await page
		.locator( `table[aria-label="Daily review transactions"] tr[data-transaction-id="${ transactionId }"]` )
		.getByRole( "button", { name: new RegExp( `^Change category for ${ merchant };` ) } )
		.click();
	const picker = page.getByRole( "dialog", { name: "Choose category" } );
	await picker.getByRole( "button", { name: category, exact: true } ).click();
	await expect( picker ).toHaveCount( 0 );
}

// Asserts the desktop rows, the mobile cards, the footer range and the current
// page marker for one page of `matching` records.
async function expectPage(
	page: Page,
	matching: string[],
	pageNumber: number,
	pageSize: number,
	total: number
) {
	const expected = matching.slice( ( pageNumber - 1 ) * pageSize, pageNumber * pageSize );
	await expect.poll( () => idsOf( desktopRows( page ) ) ).toEqual( expected );
	await expect.poll( () => idsOf( mobileCards( page ), "data-mobile-record-id" ) ).toEqual( expected );
	await expect( footerCount( page ) ).toHaveText(
		rangeText(
			( pageNumber - 1 ) * pageSize + 1,
			( pageNumber - 1 ) * pageSize + expected.length,
			matching.length,
			total
		)
	);
}

test( "shows 50 records per page by default and Next shows the rest", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 60 );
	await openPrototype( page );
	const all = recordIds( 60 );

	await expect( desktopRows( page ) ).toHaveCount( 50 );
	await expect( mobileCards( page ) ).toHaveCount( 50 );
	expect( await idsOf( desktopRows( page ) ) ).toEqual( all.slice( 0, 50 ) );
	await expect( footerCount( page ) ).toHaveText( "Showing 1–50 of 72 matching · 72 demo transactions" );
	await expect( numberButton( page, 1 ) ).toHaveAttribute( "aria-current", "page" );
	expect( await savedPageSizes( page ) ).toEqual( [ null ] );

	await stepButton( page, "Next page" ).click();
	await expect( desktopRows( page ) ).toHaveCount( 22 );
	await expect( mobileCards( page ) ).toHaveCount( 22 );
	expect( await idsOf( desktopRows( page ) ) ).toEqual( all.slice( 50 ) );
	await expect( footerCount( page ) ).toHaveText( "Showing 51–72 of 72 matching · 72 demo transactions" );
	await expect( numberButton( page, 2 ) ).toHaveAttribute( "aria-current", "page" );
	await expect( stepButton( page, "Next page" ) ).toHaveAttribute( "aria-disabled", "true" );
} );

test( "page numbers and Previous/Next show the right records on desktop", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 18, { pageSize: 10 } );
	await openPrototype( page );
	const all   = recordIds( 18 );
	expect( all ).toHaveLength( 30 );
	const check = ( pageNumber: number ) => expectPage( page, all, pageNumber, 10, 30 );

	await check( 1 );
	await expect( pagerIn( page ).getByText( "of 3", { exact: true } ) ).toBeHidden();
	await expect( pagerIn( page ) ).toHaveAccessibleName( "Transactions to review pages" );
	await numberButton( page, 2 ).click();
	await check( 2 );
	await numberButton( page, 3 ).click();
	await check( 3 );
	await numberButton( page, 1 ).click();
	await check( 1 );

	await stepButton( page, "Next page" ).click();
	await check( 2 );
	await stepButton( page, "Next page" ).click();
	await check( 3 );
	await stepButton( page, "Previous page" ).click();
	await check( 2 );
	await stepButton( page, "Previous page" ).click();
	await check( 1 );
} );

test( "Next shows the right cards on mobile with the page field and no number buttons", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 390, height: 844 } );
	await seedSamples( page, 18, { pageSize: 10 } );
	await openPrototype( page );
	const all  = recordIds( 18 );
	const html = page.locator( "html" );

	await expectPage( page, all, 1, 10, 30 );
	await expectCurrent( page, 1, 3 );
	await expect( pagerIn( page ).getByRole( "button", { name: /^Page \d+$/ } ) ).toHaveCount( 1 );
	await expect( numberButton( page, 2 ) ).toHaveCount( 0 );
	await expect( stepButton( page, "Previous page" ) ).toHaveText( "Previous" );
	await expect( stepButton( page, "Next page" ) ).toHaveText( "Next" );
	await expect( mobileCards( page ).first() ).toBeVisible();

	await stepButton( page, "Next page" ).click();
	await expectPage( page, all, 2, 10, 30 );
	await expectCurrent( page, 2, 3 );
	await stepButton( page, "Next page" ).click();
	await expectPage( page, all, 3, 10, 30 );
	await expectCurrent( page, 3, 3 );
	await stepButton( page, "Previous page" ).click();
	await expectPage( page, all, 2, 10, 30 );
	await expect( html ).toHaveJSProperty( "scrollWidth", 390 );
} );

test( "page numbers fill the space between Previous and Next and use ellipses only when they run out", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, MAX_ADDED_TRANSACTIONS, { pageSize: 1 } );
	await openPrototype( page );
	const total   = SEEDED + MAX_ADDED_TRANSACTIONS;
	const nav     = pagerIn( page );
	const list    = nav.locator( "ul" );
	const current = nav.locator( '[aria-current="page"]' );
	const gaps    = nav.locator( 'li[aria-hidden="true"]' );

	// As many 44px buttons with 4px gaps as fit in the space left for them.
	const room        = await nav.evaluate( ( element ) => {
		const [ previous, next ] = element.querySelectorAll( ":scope > button" );
		const style              = getComputedStyle( element );
		const gap                = parseFloat( style.columnGap );
		const width              =
			element.clientWidth -
			parseFloat( style.paddingLeft ) -
			parseFloat( style.paddingRight ) -
			previous.getBoundingClientRect().width -
			next.getBoundingClientRect().width -
			2 * gap;
		return Math.floor( ( width + 4 ) / 48 );
	} );
	expect( room ).toBeGreaterThan( 7 );
	await expect.poll( () => pageLabels( page ) ).toHaveLength( room );
	const startLabels = await pageLabels( page );
	expect( startLabels.at( -2 ) ).toBe( "…" );
	expect( startLabels.at( -1 ) ).toBe( String( total ) );
	expect( startLabels.slice( 0, room - 2 ) ).toEqual(
		Array.from( { length: room - 2 }, ( _, index ) => String( index + 1 ) )
	);
	const listRect    = await rectOf( list );

	await numberButton( page, room - 2 ).click();
	await expect( current ).toHaveAccessibleName( `Page ${ room - 2 }` );
	await expect( gaps ).toHaveCount( 2 );
	await expect.poll( () => pageLabels( page ) ).toHaveLength( room );
	expectSameRect( await rectOf( list ), listRect, "page list" );

	await numberButton( page, total ).click();
	await expect( current ).toHaveAccessibleName( `Page ${ total }` );
	await expect( gaps ).toHaveCount( 1 );
	expect( ( await pageLabels( page ) )[ 1 ] ).toBe( "…" );

	for ( const button of await nav.getByRole( "button" ).all() ) {
		const box = await button.boundingBox();
		expect( box?.width ).toBeGreaterThanOrEqual( 44 );
		expect( box?.height ).toBeGreaterThanOrEqual( 44 );
	}
	await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 1280 );
} );

test( "twelve pages are all listed when they fit and fold into an ellipsis when they do not", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await seedSamples( page, MAX_ADDED_TRANSACTIONS, { pageSize: 10 } );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await openPrototype( page );
	const every = Array.from( { length: 12 }, ( _, index ) => String( index + 1 ) );
	await expect.poll( () => pageLabels( page ) ).toEqual( every );

	// Narrower, the same pages no longer fit: fewer slots, with a gap.
	await page.setViewportSize( { width: 900, height: 900 } );
	await expect.poll( async () => ( await pageLabels( page ) ).includes( "…" ) ).toBe( true );
	const labels = await pageLabels( page );
	expect( labels.length ).toBeGreaterThanOrEqual( 7 );
	expect( labels.length ).toBeLessThan( 12 );
	expect( labels[ 0 ] ).toBe( "1" );
	expect( labels.at( -2 ) ).toBe( "…" );
	expect( labels.at( -1 ) ).toBe( "12" );
	await expect( numberButton( page, 1 ) ).toHaveAttribute( "aria-current", "page" );
} );

for ( const [ added, pages ] of [
	[ 40, 6 ],
	[ 58, 7 ],
] ) {
	test( `${ pages } pages list every page with no ellipsis`, async ( { page } ) => {
		test.setTimeout( 90_000 );
		await page.setViewportSize( { width: 1280, height: 900 } );
		await seedSamples( page, added, { pageSize: 10 } );
		await openPrototype( page );
		const every = Array.from( { length: pages }, ( _, index ) => String( index + 1 ) );

		for ( const target of [ 4, pages, 1 ] ) {
			await numberButton( page, target ).click();
			await expect.poll( () => pageLabels( page ) ).toEqual( every );
			await expect( pagerIn( page ).locator( 'li[aria-hidden="true"]' ) ).toHaveCount( 0 );
			await expect( numberButton( page, target ) ).toHaveAttribute( "aria-current", "page" );
		}
	} );
}

test( "the end controls stay focusable and inert, and focus stays on the activated control", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 18, { pageSize: 10 } );
	await openPrototype( page );
	const all         = recordIds( 18 );
	const previous    = stepButton( page, "Previous page" );
	const next        = stepButton( page, "Next page" );
	const notDisabled = ( button: Locator ) => button.evaluate( ( element ) => !element.hasAttribute( "disabled" ) );

	await expect( previous ).toHaveAttribute( "aria-disabled", "true" );
	await expect( next ).not.toHaveAttribute( "aria-disabled", "true" );
	expect( await notDisabled( previous ) ).toBe( true );
	// Playwright treats aria-disabled controls as disabled, so force the click a
	// real pointer would make.
	await previous.click( { force: true } );
	await expect( previous ).toBeFocused();
	await expectPage( page, all, 1, 10, 30 );

	await next.click();
	await expectPage( page, all, 2, 10, 30 );
	await expect( next ).toBeFocused();
	await next.click();
	await expectPage( page, all, 3, 10, 30 );
	await expect( next ).toBeFocused();
	await expect( next ).toHaveAttribute( "aria-disabled", "true" );
	expect( await notDisabled( next ) ).toBe( true );
	await next.click( { force: true } );
	await expect( next ).toBeFocused();
	await expectPage( page, all, 3, 10, 30 );

	await numberButton( page, 2 ).click();
	await expectPage( page, all, 2, 10, 30 );
	await expect( numberButton( page, 2 ) ).toBeFocused();
	await numberButton( page, 1 ).click();
	await expect( numberButton( page, 1 ) ).toBeFocused();
	await expect( previous ).toHaveAttribute( "aria-disabled", "true" );
} );

test( "switching the pre-filter returns to page 1", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 60, { pageSize: 10, preFilters: [ samplesFilter ] } );
	await openPrototype( page );
	const all     = recordIds( 60 );
	const samples = all.slice( SEEDED );

	for ( let step = 0; step < 3; step += 1 ) {
		await stepButton( page, "Next page" ).click();
	}
	await expect( numberButton( page, 4 ) ).toHaveAttribute( "aria-current", "page" );
	await page.getByRole( "tab", { name: /^Page samples/ } ).click();
	await expectPage( page, samples, 1, 10, 72 );
	await expect( numberButton( page, 1 ) ).toHaveAttribute( "aria-current", "page" );

	await stepButton( page, "Next page" ).click();
	await stepButton( page, "Next page" ).click();
	await stepButton( page, "Next page" ).click();
	await expectPage( page, samples, 4, 10, 72 );
	// Back on a filter that was last viewed on page 4, the page starts over too.
	await page.getByRole( "tab", { name: /^All/ } ).click();
	await expectPage( page, all, 1, 10, 72 );
	await page.getByRole( "tab", { name: /^Page samples/ } ).click();
	await expectPage( page, samples, 1, 10, 72 );
} );

test( "editing the active pre-filter's conditions returns to page 1", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	const samples = recordIds( 30 ).slice( SEEDED );
	await seedSamples( page, 30, { pageSize: 10, preFilters: [ samplesFilter ] } );
	await openPrototype( page );

	const tab = page.getByRole( "tab", { name: /^Page samples/ } );
	await tab.click();
	await stepButton( page, "Next page" ).click();
	await expectPage( page, samples, 2, 10, 42 );

	const dialog = await openEditTable( page );
	await dialog.getByRole( "button", { name: "Edit Page samples filter", exact: true } ).click();
	await dialog.getByRole( "spinbutton", { name: "Condition 1 value", exact: true } ).fill( "6" );
	await dialog.getByRole( "button", { name: "Save pre-filter", exact: true } ).click();
	await expect( dialog.getByLabel( "Filter name", { exact: true } ) ).toHaveCount( 0 );
	await closeEditTable( dialog );

	// The edited filter still matches every sample, so only the reset can
	// explain going back to page 1.
	await expect( tab ).toHaveAttribute( "aria-selected", "true" );
	await expect( tab.locator( "span" ) ).toHaveText( "30" );
	await expectPage( page, samples, 1, 10, 42 );
	await expect( numberButton( page, 1 ) ).toHaveAttribute( "aria-current", "page" );
} );

test( "changing Records per page returns to page 1", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 60 );
	await openPrototype( page );
	const all = recordIds( 60 );

	await stepButton( page, "Next page" ).click();
	await expectPage( page, all, 2, 50, 72 );
	await setRecordsPerPage( page, panels( page ), "20" );
	await expectPage( page, all, 1, 20, 72 );
	await expect( numberButton( page, 1 ) ).toHaveAttribute( "aria-current", "page" );
} );

test( "editing or adding a record keeps the current page", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 18, { pageSize: 10 } );
	await openPrototype( page );
	const all = recordIds( 18 );

	await numberButton( page, 2 ).click();
	await expectPage( page, all, 2, 10, 30 );
	await desktopRows( page )
		.first()
		.getByLabel( /^Notes for / )
		.fill( "Edited on page 2" );
	await expectPage( page, all, 2, 10, 30 );

	await addSamples( page, 1, 18 );
	await expectPage( page, recordIds( 19 ), 2, 10, 31 );
	await expect( numberButton( page, 2 ) ).toHaveAttribute( "aria-current", "page" );
	await expect( numberButton( page, 4 ) ).toBeVisible();
} );

test( "records that stop matching leave the last page with the right rows", async ( { page } ) => {
	test.setTimeout( 120_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	const samples = 25;
	const total   = SEEDED + samples;
	await seedSamples( page, samples, { pageSize: 10, preFilters: [ openSamplesFilter ] } );
	await openPrototype( page );
	await page.getByRole( "tab", { name: /^Open samples/ } ).click();
	await numberButton( page, 3 ).click();

	const edited               = new Set<string>();
	const expectRequestedPage3 = async () => {
		const matching  = recordIds( samples )
			.slice( SEEDED )
			.filter( ( id ) => !edited.has( id ) );
		const pageCount = Math.max( 1, Math.ceil( matching.length / 10 ) );
		await expectPage( page, matching, Math.min( 3, pageCount ), 10, total );
		await expect( pagerIn( page ).locator( "li" ) ).toHaveCount( pageCount === 1 ? 0 : pageCount );
		return { matching, pageCount };
	};

	await expectRequestedPage3();
	// 25 matches: page 3 holds added-21 to added-25. Categorising them one at a
	// time keeps page 3 until 20 matches remain, then page 2 is the last page.
	for ( let number = 21; number <= 25; number += 1 ) {
		await chooseCategory( page, `added-${ number }`, `Page sample ${ number }`, "Petrol" );
		edited.add( `added-${ number }` );
		const { pageCount } = await expectRequestedPage3();
		expect( pageCount ).toBe( number === 25 ? 2 : 3 );
	}
	await expect( numberButton( page, 2 ) ).toHaveAttribute( "aria-current", "page" );
	await expect( stepButton( page, "Next page" ) ).toHaveAttribute( "aria-disabled", "true" );
	await expect( footerCount( page ) ).toHaveText( rangeText( 11, 20, 20, total ) );
} );

test( "records that match again do not pull the table back to the page it left", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	const samples  = 21;
	const total    = SEEDED + samples;
	const matching = recordIds( samples ).slice( SEEDED );
	await seedSamples( page, samples, { pageSize: 10, preFilters: [ openSamplesFilter ] } );
	await openPrototype( page );
	await page.getByRole( "tab", { name: /^Open samples/ } ).click();

	await numberButton( page, 3 ).click();
	await expectPage( page, matching, 3, 10, total );
	// Page 3 held a single record, so categorising it removes the page.
	await chooseCategory( page, "added-21", "Page sample 21", "Petrol" );
	await expectPage( page, matching.slice( 0, 20 ), 2, 10, total );
	await expect( pagerIn( page ).locator( "li" ) ).toHaveCount( 2 );
	await expect( numberButton( page, 2 ) ).toHaveAttribute( "aria-current", "page" );

	// Undo makes the record match again with the same pre-filter and page size.
	// A third page exists once more, but the table stays where it is.
	await page.getByRole( "button", { name: "Undo last data edit" } ).click();
	await expect( pagerIn( page ).locator( "li" ) ).toHaveCount( 3 );
	await expectPage( page, matching, 2, 10, total );
	await expect( numberButton( page, 2 ) ).toHaveAttribute( "aria-current", "page" );
	await expect( numberButton( page, 3 ) ).not.toHaveAttribute( "aria-current", "page" );
} );

test( "page changes are announced in a hidden live region and record edits are not", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 18, { pageSize: 10, preFilters: [ samplesFilter ] } );
	await openPrototype( page );
	const live = liveIn( panels( page ) );

	await expect( live ).toHaveAttribute( "role", "status" );
	await expect( live ).toHaveAttribute( "aria-atomic", "true" );
	await expect( live ).toHaveText( "" );
	await expect( footerCount( page ) ).toHaveText( rangeText( 1, 10, 30, 30 ) );
	await expect( footerCount( page ) ).not.toHaveAttribute( "role", "status" );
	await expect(
		panels( page )
			.getByRole( "status" )
			.filter( { hasText: /^Showing / } )
	).toHaveCount( 0 );

	await stepButton( page, "Next page" ).click();
	await expect( live ).toHaveText( "Page 2 of 3, showing 11–20 of 30 matching" );
	await numberButton( page, 1 ).click();
	await expect( live ).toHaveText( "Page 1 of 3, showing 1–10 of 30 matching" );
	await numberButton( page, 3 ).click();
	await expect( live ).toHaveText( "Page 3 of 3, showing 21–30 of 30 matching" );
	await numberButton( page, 2 ).click();
	const announced = "Page 2 of 3, showing 11–20 of 30 matching";
	await expect( live ).toHaveText( announced );

	// Editing and adding records changes the visible count, not the announcement.
	await desktopRows( page )
		.first()
		.getByLabel( /^Notes for / )
		.fill( "Edited on page 2" );
	await addSamples( page, 1, 18 );
	await expect( footerCount( page ) ).toHaveText( rangeText( 11, 20, 31, 31 ) );
	await expect( live ).toHaveText( announced );

	// A new pre-filter starts again at page 1 with nothing to announce.
	await page.getByRole( "tab", { name: /^Page samples/ } ).click();
	await expect( footerCount( page ) ).toHaveText( rangeText( 1, 10, 18, 31 ) );
	await expect( live ).toHaveText( "" );
	await stepButton( page, "Next page" ).click();
	await expect( live ).toHaveText( "Page 2 of 2, showing 11–18 of 18 matching" );
} );

test( "a pre-filter with no matches shows the empty state, the empty footer and no pager", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 60, { preFilters: [ nothingFilter ] } );
	await openPrototype( page );

	await stepButton( page, "Next page" ).click();
	await expect( desktopRows( page ) ).toHaveCount( 22 );
	await page.getByRole( "tab", { name: /^Nothing/ } ).click();

	await expect( desktopRows( page ) ).toHaveCount( 0 );
	await expect( page.getByRole( "cell", { name: /No transactions match this pre-filter/ } ) ).toBeVisible();
	await expect(
		page.getByRole( "cell" ).getByText( "This filter is clear. Switch to All to see every transaction." )
	).toBeVisible();
	await expect( footerCount( page ) ).toHaveText( "Showing 0 of 0 matching · 72 demo transactions" );
	await expect( pagerIn( page ) ).toHaveCount( 0 );
} );

test( "one page of records has no pager", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await openPrototype( page );
	await expect( desktopRows( page ) ).toHaveCount( SEEDED );
	await expect( footerCount( page ) ).toHaveText( rangeText( 1, SEEDED, SEEDED, SEEDED ) );
	await expect( pagerIn( page ) ).toHaveCount( 0 );
} );

test( "exactly one full page has no pager", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 38 );
	await openPrototype( page );
	await expect( desktopRows( page ) ).toHaveCount( 50 );
	await expect( footerCount( page ) ).toHaveText( "Showing 1–50 of 50 matching · 50 demo transactions" );
	await expect( pagerIn( page ) ).toHaveCount( 0 );
} );

test( "each table keeps its own page and saved page size", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 1000 } );
	await seedSamples( page, 60 );
	await openPrototype( page );
	const all    = recordIds( 60 );
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect( panels( page ) ).toHaveCount( 2 );
	const tableA = panels( page ).nth( 0 );
	const tableB = panels( page ).nth( 1 );

	await setRecordsPerPage( page, tableA, "20" );
	await setRecordsPerPage( page, tableB, "30" );
	await stepButton( tableA, "Next page" ).click();
	await stepButton( tableA, "Next page" ).click();
	await expect.poll( () => idsOf( rowsIn( tableA ) ) ).toEqual( all.slice( 40, 60 ) );
	await expect.poll( () => idsOf( rowsIn( tableB ) ) ).toEqual( all.slice( 0, 30 ) );

	await numberButton( tableB, 2 ).click();
	await expect.poll( () => idsOf( rowsIn( tableB ) ) ).toEqual( all.slice( 30, 60 ) );
	await expect.poll( () => idsOf( rowsIn( tableA ) ) ).toEqual( all.slice( 40, 60 ) );
	await expect( footerCount( tableA ) ).toHaveText( rangeText( 41, 60, 72, 72 ) );
	await expect( footerCount( tableB ) ).toHaveText( rangeText( 31, 60, 72, 72 ) );
	await expect.poll( () => savedPageSizes( page ) ).toEqual( [ 20, 30 ] );

	await page.reload();
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	await expect( panels( page ) ).toHaveCount( 2 );
	await expect.poll( () => idsOf( rowsIn( tableA ) ) ).toEqual( all.slice( 0, 20 ) );
	await expect.poll( () => idsOf( rowsIn( tableB ) ) ).toEqual( all.slice( 0, 30 ) );
	await expect( numberButton( tableA, 1 ) ).toHaveAttribute( "aria-current", "page" );
	await expect( numberButton( tableB, 1 ) ).toHaveAttribute( "aria-current", "page" );
	expect( await savedPageSizes( page ) ).toEqual( [ 20, 30 ] );
} );

// Layout can measure a 44px button as 43.99998px; the target is still 44px.
const SUBPIXEL = 0.01;

for ( const width of [ 390, 320 ] ) {
	test( `the pager does not overflow the page at ${ width }px`, async ( { page } ) => {
		test.setTimeout( 90_000 );
		await page.setViewportSize( { width, height: 844 } );
		await seedSamples( page, MAX_ADDED_TRANSACTIONS, { pageSize: 10 } );
		await openPrototype( page );
		const html = page.locator( "html" );

		let current = 1;
		for ( const target of [ 1, 6, 12 ] ) {
			while ( current < target ) {
				await stepButton( page, "Next page" ).click();
				current += 1;
				await expectCurrent( page, current, 12 );
			}
			await expectCurrent( page, target, 12 );
			await expect( pagerIn( page ) ).toBeVisible();
			await expect( html ).toHaveJSProperty( "scrollWidth", width );
			for ( const button of await pagerIn( page ).getByRole( "button" ).all() ) {
				const box = await button.boundingBox();
				expect( box?.x ).toBeGreaterThanOrEqual( 0 );
				expect( ( box?.x ?? 0 ) + ( box?.width ?? 0 ) ).toBeLessThanOrEqual( width );
				expect( box?.width ).toBeGreaterThanOrEqual( 44 - SUBPIXEL );
				expect( box?.height ).toBeGreaterThanOrEqual( 44 - SUBPIXEL );
			}
		}
	} );
}

test( "changing page does not scroll back to the table top", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 700 } );
	await seedSamples( page, 60, { pageSize: 10 } );
	await openPrototype( page );
	const section    = page.getByRole( "region", { name: "Transaction records" } );
	const sectionTop = () => section.evaluate( ( element ) => element.getBoundingClientRect().top );

	await pagerIn( page ).scrollIntoViewIfNeeded();
	expect( await sectionTop() ).toBeLessThan( -100 );
	await clickWithoutMoving( page, pagerIn( page ), stepButton( page, "Next page" ), "Next" );
	// The table's top is still above the viewport: nothing scrolled to it.
	expect( await sectionTop() ).toBeLessThan( -100 );
	await expect( numberButton( page, 2 ) ).toHaveAttribute( "aria-current", "page" );
} );

for ( const anchoring of [ "browser default", "disabled" ] as const ) {
	test( `the pager stays where it was while the page changes on desktop with ${ anchoring } scroll anchoring`, async ( {
		page,
	} ) => {
		test.setTimeout( 120_000 );
		await page.setViewportSize( { width: 1280, height: 800 } );
		// 72 records at 10 a page: eight pages, the last holding two rows.
		await seedSamples( page, 60, { pageSize: 10 } );
		await openPrototype( page );
		if ( anchoring === "disabled" ) {
			await turnOffScrollAnchoring( page );
		}
		// A second table below keeps the document tall enough to scroll either way.
		await page.getByRole( "button", { name: "Add table", exact: true } ).click();
		await expect( panels( page ) ).toHaveCount( 2 );
		const tableA = panels( page ).nth( 0 );
		const nav    = pagerIn( tableA );
		await placeAt( nav, 400 );

		const rowCount = ( count: number ) => expect( rowsIn( tableA ) ).toHaveCount( count );
		await clickWithoutMoving( page, nav, stepButton( tableA, "Next page" ), "Next p1>p2" );
		await rowCount( 10 );
		await clickWithoutMoving( page, nav, numberButton( tableA, 3 ), "Page 3 p2>p3" );
		await expect( numberButton( tableA, 3 ) ).toHaveAttribute( "aria-current", "page" );
		await clickWithoutMoving( page, nav, stepButton( tableA, "Previous page" ), "Previous p3>p2" );
		await rowCount( 10 );
		// The jump to the short last page removes eight rows above the pager.
		await clickWithoutMoving( page, nav, numberButton( tableA, 8 ), "Page 8 p2>p8" );
		await rowCount( 2 );
		await expect( numberButton( tableA, 8 ) ).toHaveAttribute( "aria-current", "page" );
		await clickWithoutMoving( page, nav, stepButton( tableA, "Previous page" ), "Previous p8>p7" );
		await rowCount( 10 );
		await clickWithoutMoving( page, nav, stepButton( tableA, "Next page" ), "Next p7>p8" );
		await rowCount( 2 );
	} );
}

for ( const anchoring of [ "browser default", "disabled" ] as const ) {
	test( `Previous, Next and the page list never move while paging through every page with ${ anchoring } scroll anchoring`, async ( {
		page,
	} ) => {
		test.setTimeout( 120_000 );
		await page.setViewportSize( { width: 1280, height: 800 } );
		await seedSamples( page, 60, { pageSize: 10 } );
		await openPrototype( page );
		if ( anchoring === "disabled" ) {
			await turnOffScrollAnchoring( page );
		}
		await page.getByRole( "button", { name: "Add table", exact: true } ).click();
		await expect( panels( page ) ).toHaveCount( 2 );
		const tableA   = panels( page ).nth( 0 );
		const nav      = pagerIn( tableA );
		const previous = stepButton( tableA, "Previous page" );
		const next     = stepButton( tableA, "Next page" );
		const list     = nav.locator( "ul" );
		await placeAt( nav, 400 );

		const previousRect = await rectOf( previous );
		const nextRect     = await rectOf( next );
		const listRect     = await rectOf( list );
		const navRect      = await rectOf( nav );
		for ( const [ from, to, control ] of [
			...Array.from( { length: 7 }, ( _, index ) => [ index + 1, index + 2, next ] as const ),
			...Array.from( { length: 7 }, ( _, index ) => [ 8 - index, 7 - index, previous ] as const ),
		] ) {
			await control.click();
			await expect( numberButton( tableA, to ) ).toHaveAttribute( "aria-current", "page" );
			expectSameRect( await rectOf( previous ), previousRect, `Previous on p${ from }>p${ to }` );
			expectSameRect( await rectOf( next ), nextRect, `Next on p${ from }>p${ to }` );
			expectSameRect( await rectOf( list ), listRect, `page list on p${ from }>p${ to }` );
			expectSameRect( await rectOf( nav ), navRect, `pager on p${ from }>p${ to }` );
		}
		console.log(
			`pager at page 1: previous x ${ previousRect.x.toFixed( 1 ) }, next x ${ nextRect.x.toFixed( 1 ) }, list x ${ listRect.x.toFixed( 1 ) } width ${ listRect.width.toFixed( 1 ) }; unchanged on all 14 steps`
		);
	} );
}

for ( const anchoring of [ "browser default", "disabled" ] as const ) {
	test( `the pager stays where it was while the page changes on mobile with ${ anchoring } scroll anchoring`, async ( {
		page,
	} ) => {
		test.setTimeout( 120_000 );
		await page.setViewportSize( { width: 390, height: 844 } );
		// 52 records at 10 a page: six pages, the last holding two cards.
		await seedSamples( page, 40, { pageSize: 10 } );
		await openPrototype( page );
		if ( anchoring === "disabled" ) {
			await turnOffScrollAnchoring( page );
		}
		await page.getByRole( "button", { name: "Add table", exact: true } ).click();
		await expect( panels( page ) ).toHaveCount( 2 );
		const tableA = panels( page ).nth( 0 );
		const nav    = pagerIn( tableA );
		await placeAt( nav, 500 );

		for ( let target = 2; target <= 6; target += 1 ) {
			await clickWithoutMoving(
				page,
				nav,
				stepButton( tableA, "Next page" ),
				`Next p${ target - 1 }>p${ target }`
			);
			await expectCurrent( tableA, target, 6 );
		}
		await expect( tableA.locator( "[data-mobile-record-id]" ) ).toHaveCount( 2 );
		for ( let target = 5; target >= 1; target -= 1 ) {
			await clickWithoutMoving(
				page,
				nav,
				stepButton( tableA, "Previous page" ),
				`Previous p${ target + 1 }>p${ target }`
			);
			await expectCurrent( tableA, target, 6 );
		}
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 390 );
	} );
}

test( "Records per page rounds, clamps to 1 through 100, and restarts paging", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, MAX_ADDED_TRANSACTIONS );
	await openPrototype( page );
	const total = SEEDED + MAX_ADDED_TRANSACTIONS;
	const all   = recordIds( MAX_ADDED_TRANSACTIONS );
	await expect( desktopRows( page ) ).toHaveCount( DEFAULT_PAGE_SIZE );

	let dialog  = await openEditTable( page );
	const input = dialog.getByRole( "spinbutton", { name: "Records per page", exact: true } );
	await expect( input ).toHaveValue( String( DEFAULT_PAGE_SIZE ) );
	await expect( input ).toHaveAttribute( "type", "number" );
	await expect( input ).toHaveAccessibleDescription( "Shows up to 100 records on each page." );
	await expect( input ).toHaveAttribute( "min", String( MIN_PAGE_SIZE ) );
	await expect( input ).toHaveAttribute( "max", String( MAX_PAGE_SIZE ) );
	await expect( input ).toHaveAttribute( "step", "1" );
	await expect( dialog ).toContainText( "Shows up to 100 records on each page." );

	await commitRecordsPerPage( dialog, "10" );
	await expect( input ).toHaveValue( "10" );
	await closeEditTable( dialog );
	await expectPage( page, all, 1, 10, total );
	await stepButton( page, "Next page" ).click();
	await expectPage( page, all, 2, 10, total );

	const cases = [
		{ typed: "500", clamped: MAX_PAGE_SIZE },
		{ typed: "0", clamped: MIN_PAGE_SIZE },
		{ typed: "25.4", clamped: 25 },
	];
	for ( const { typed, clamped } of cases ) {
		dialog      = await openEditTable( page );
		const field = await commitRecordsPerPage( dialog, typed );
		await expect( field ).toHaveValue( String( clamped ) );
		await closeEditTable( dialog );
		await expectPage( page, all, 1, clamped, total );
		await stepButton( page, "Next page" ).click();
		await expectPage( page, all, 2, clamped, total );
	}
} );

test( "Records per page rounds a typed decimal when Tab leaves the field", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 60 );
	await openPrototype( page );

	const dialog = await openEditTable( page );
	const input  = dialog.getByRole( "spinbutton", { name: "Records per page", exact: true } );
	await input.fill( "25.6" );
	await input.press( "Tab" );
	await expect( input ).toHaveValue( "26" );
	await closeEditTable( dialog );
	await expect( desktopRows( page ) ).toHaveCount( 26 );
	await expect( footerCount( page ) ).toHaveText( rangeText( 1, 26, 72, 72 ) );
} );

test( "the page size is saved and restored while the page is not", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, 60 );
	await openPrototype( page );
	const all = recordIds( 60 );

	const dialog = await openEditTable( page );
	await commitRecordsPerPage( dialog, "25" );
	await closeEditTable( dialog );
	await expect( desktopRows( page ) ).toHaveCount( 25 );
	await expect.poll( () => savedPageSizes( page ) ).toEqual( [ 25 ] );
	const saved  = await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY );
	expect( tableItems( restoreState( saved ).viewLayouts.daily )[ 0 ].pageSize ).toBe( 25 );

	await stepButton( page, "Next page" ).click();
	await expectPage( page, all, 2, 25, 72 );

	await page.reload();
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	await expectPage( page, all, 1, 25, 72 );
	const restored = await openEditTable( page );
	await expect( restored.getByLabel( "Records per page", { exact: true } ) ).toHaveValue( "25" );
} );

test( "the current page opens as a field: Enter jumps, rounding and clamping; Escape and blur restore", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, MAX_ADDED_TRANSACTIONS, { pageSize: 10 } );
	await openPrototype( page );
	const all   = recordIds( MAX_ADDED_TRANSACTIONS );
	const total = all.length;
	const field = pageField( page );
	await expect( field ).toHaveCount( 0 );
	await expect( currentButton( page ) ).toHaveAccessibleDescription( "Select to type a page number" );

	// Clicking the current page opens the field with its number selected.
	await currentButton( page ).click();
	await expect( field ).toBeFocused();
	await expect( field ).toHaveValue( "1" );
	await expect( field ).toHaveAccessibleDescription( "of 12" );
	await page.keyboard.type( "7" );
	await expect( field ).toHaveValue( "7" );
	await page.keyboard.press( "Enter" );
	await expectPage( page, all, 7, 10, total );
	await expectCurrent( page, 7 );
	await expect( field ).toHaveCount( 0 );
	await expect( currentButton( page ) ).toBeFocused();

	// The keyboard opens it too.
	for ( const [ typed, landed ] of [
		[ "99", 12 ],
		[ "0", 1 ],
		[ "2.6", 3 ],
	] as const ) {
		await currentButton( page ).press( "Enter" );
		await field.fill( typed );
		await field.press( "Enter" );
		await expectCurrent( page, landed );
		await expect( currentButton( page ) ).toBeFocused();
	}
	await expectPage( page, all, 3, 10, total );
	await expect( liveIn( panels( page ).first() ) ).toHaveText( `Page 3 of 12, showing 21–30 of ${ total } matching` );

	for ( const typed of [ "", "abc" ] ) {
		await currentButton( page ).click();
		await field.fill( typed );
		await field.press( "Enter" );
		await expectCurrent( page, 3 );
		await expect( currentButton( page ) ).toBeFocused();
	}
	await currentButton( page ).click();
	await field.fill( "9" );
	await field.press( "Escape" );
	await expectCurrent( page, 3 );
	await expect( currentButton( page ) ).toBeFocused();
	await currentButton( page ).click();
	await field.fill( "9" );
	await field.blur();
	await expectCurrent( page, 3 );
	await expect( field ).toHaveCount( 0 );
	await expectPage( page, all, 3, 10, total );
} );

test( "on mobile the pager shows only the editable current page and the count, and fits at 320px", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 320, height: 812 } );
	await seedSamples( page, MAX_ADDED_TRANSACTIONS, { pageSize: 1 } );
	await openPrototype( page );
	const total = SEEDED + MAX_ADDED_TRANSACTIONS;
	await expectCurrent( page, 1, total );
	await expect( pagerIn( page ).getByRole( "button", { name: /^Page \d+$/ } ) ).toHaveCount( 1 );
	await currentButton( page ).click();
	await pageField( page ).fill( "90" );
	await pageField( page ).press( "Enter" );
	await expectCurrent( page, 90, total );
	// Measure once the new number has finished sliding in.
	await page.waitForFunction( () => document.getAnimations().length === 0 );
	await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 320 );
	const boxes = await Promise.all(
		[
			stepButton( page, "Previous page" ),
			currentButton( page ),
			pagerIn( page ).getByText( `of ${ total }`, { exact: true } ),
			stepButton( page, "Next page" ),
		].map( rectOf )
	);
	for ( let index = 1; index < boxes.length; index += 1 ) {
		expect( boxes[ index - 1 ].x + boxes[ index - 1 ].width ).toBeLessThan( boxes[ index ].x );
	}
	for ( const box of [ boxes[ 0 ], boxes[ 1 ], boxes[ 3 ] ] ) {
		expect( box.height ).toBeGreaterThanOrEqual( 44 );
	}
} );

test( "the current-page pill settles on the current page, and lands at once with reduced motion", async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	await seedSamples( page, MAX_ADDED_TRANSACTIONS, { pageSize: 1 } );
	const total               = SEEDED + MAX_ADDED_TRANSACTIONS;
	await openPrototype( page );
	const pill                = pagerIn( page ).locator( "[data-pager-pill]" );
	const current             = pagerIn( page ).locator( '[aria-current="page"]' );
	const expectPillOnCurrent = async () =>
		expect
			.poll( async () => {
				const [ a, b ] = [ await rectOf( pill ), await rectOf( current ) ];
				return Math.max( Math.abs( a.x - b.x ), Math.abs( a.width - b.width ), Math.abs( a.y - b.y ) );
			} )
			.toBeLessThanOrEqual( 1 );

	await expectPillOnCurrent();
	await numberButton( page, 5 ).click();
	await expectPillOnCurrent();
	await numberButton( page, 13 ).click();
	await expectPillOnCurrent();
	// In the middle, Next shifts the numbers while the pill keeps its slot.
	await stepButton( page, "Next page" ).click();
	await expectPillOnCurrent();

	await page.emulateMedia( { reducedMotion: "reduce" } );
	await numberButton( page, total ).click();
	// The pill's new place is written on the next frame, before it is painted.
	await page.evaluate( () => new Promise( requestAnimationFrame ) );
	expectSameRect( await rectOf( pill ), await rectOf( current ), "pill" );
	// The pill's accent copy of the number sits exactly over the real one.
	expectSameRect(
		await rectOf( pill.locator( `[data-page="${ total }"]` ) ),
		await rectOf( current.locator( ".." ) ),
		"pill copy of the last page"
	);
	await expect( pill.locator( `[data-page="${ total }"]` ) ).toHaveText( String( total ) );
} );
