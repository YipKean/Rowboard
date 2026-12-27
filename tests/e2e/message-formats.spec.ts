import { expect, test, type Page } from "@playwright/test";
import {
	connect,
	editor,
	liveCard,
	openAs,
	openScreen,
	RECEIPT,
	RECEIVER,
	screen,
} from "../support/messageFormats";
import { resetServerData } from "../support/serverViews";
import type { FormatDocument, MessageFormat } from "@/lib/messageFormats/document";

const WORDING = "Paid RM{amount} at {merchant}. You earned {points} points";

/** Selects `words` in the wording box, as a person does before choosing a field. */
async function replaceWords( page: Page, words: string, field: string ) {
	const box = editor( page ).getByLabel( "How the message is worded" );
	await box.evaluate( ( element: HTMLTextAreaElement, part ) => {
		const start = element.value.indexOf( part );
		element.focus();
		element.setSelectionRange( start, start + part.length );
	}, words );
	// Beside the box on a phone, and in the panel on the right on a computer.
	await screen( page )
		.getByRole( "button", { name: `{${ field }}`, exact: true } )
		.filter( { visible: true } )
		.first()
		.click();
}

test.beforeEach( async ( { request } ) => {
	await request.post( `${ RECEIVER }reset` );
	await request.post( `${ RECEIVER }add`, { data: { title: "Payment", text: RECEIPT } } );
} );

for ( const [ name, viewport ] of [
	[ "computer", { width: 1280, height: 900 } ],
	[ "phone", { width: 390, height: 844 } ],
] as const ) {
	test( `an unread message becomes a format and a column on a ${ name }`, async ( { page } ) => {
		await page.setViewportSize( viewport );
		await page.goto( "/" );
		await connect( page );
		await openScreen( page );
		await screen( page ).getByRole( "button", { name: "Add format", exact: true } ).click();
		await editor( page ).getByRole( "button", { name: RECEIPT, exact: true } ).click();
		await replaceWords( page, "RM18.90", "amount" );
		await replaceWords( page, "Kopi Corner", "merchant" );
		const box = editor( page ).getByLabel( "How the message is worded" );
		await box.fill( ( await box.inputValue() ).replace( "19 points", "{points} points" ) );
		await expect( box ).toHaveValue( WORDING );
		await expect( editor( page ).getByText( "It fits. The table gets:" ) ).toBeVisible();
		await expect( editor( page ).getByRole( "button", { name: "Number", exact: true } ) ).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			)
		).toBeLessThanOrEqual( 0 );
		await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
		await expect( screen( page ).getByText( /^Format saved, and its new column/ ) ).toBeVisible();
		await expect( screen( page ).getByText( /Reads 1 recent message/ ) ).toBeVisible();

		await screen( page ).getByRole( "button", { name: "Open the view", exact: true } ).click();
		const row = liveCard( page )
			.locator( "tr, li, article" )
			.filter( { hasText: "Kopi Corner" } )
			.filter( { visible: true } )
			.first();
		await expect( row ).toContainText( "MYR 18.90" );
		await expect( row ).toContainText( "19" );
		await expect(
			liveCard( page ).getByText( "Points", { exact: true } ).filter( { visible: true } ).first()
		).toBeVisible();

		// This server has no storage, so the format is this browser's own and is there after a reload.
		await page.reload();
		await openScreen( page );
		await expect( screen( page ).getByText( "Kept in this browser only." ) ).toBeVisible();
		await expect( screen( page ).getByRole( "button", { name: `Edit “${ WORDING }”` } ) ).toBeVisible();
	} );
}

test( "a wording that can't work is explained before it is saved", async ( { page } ) => {
	await page.goto( "/" );
	await openScreen( page );
	await screen( page ).getByRole( "button", { name: "Add format", exact: true } ).click();
	await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
	await expect( editor( page ).getByRole( "alert" ) ).toHaveText( "Type the message first." );
	await editor( page ).getByLabel( "How the message is worded" ).fill( WORDING );
	await editor( page ).getByLabel( "Try it on a message" ).fill( "Refunded RM18.90 at Kopi Corner" );
	await expect( editor( page ).getByRole( "status" ) ).toContainText( "The format says “Paid" );
	await expect( editor( page ).getByRole( "alert" ) ).toHaveCount( 0 );
} );

test( "formats are shared, two devices can add at once and a viewer can only read them", async ( {
	browser,
} ) => {
	await resetServerData();
	const first  = await openAs( browser, "editor" );
	const second = await openAs( browser, "owner" );
	await openScreen( first.page );
	await openScreen( second.page );
	for ( const [ page, group ] of [
		[ first.page, "Shops" ],
		[ second.page, "Bills" ],
	] as const ) {
		await screen( page ).getByRole( "button", { name: "Add group", exact: true } ).click();
		await screen( page ).getByLabel( "Group name" ).fill( group );
		await screen( page ).getByRole( "button", { name: "Create group", exact: true } ).click();
		await expect( screen( page ).getByRole( "heading", { name: group, exact: true } ) ).toBeVisible();
	}
	await expect( screen( second.page ).getByRole( "heading", { name: "Shops", exact: true } ) ).toBeVisible();

	const viewer = await openAs( browser, "viewer" );
	await openScreen( viewer.page );
	await expect( screen( viewer.page ).getByRole( "heading", { name: "Bills", exact: true } ) ).toBeVisible();
	await expect( screen( viewer.page ).getByText( /^Your role can read these formats/ ) ).toBeVisible();
	await expect( screen( viewer.page ).getByRole( "button", { name: /^(Add|Edit|Delete|Rename)/ } ) ).toHaveCount(
		0
	);
	await Promise.all( [ first, second, viewer ].map( ( { context } ) => context.close() ) );
} );

test( "an open draft survives another Add click and Cancel restores focus", async ( { page } ) => {
	await page.goto( "/" );
	await openScreen( page );
	await screen( page ).getByRole( "button", { name: "Add group", exact: true } ).click();
	await screen( page ).getByLabel( "Group name" ).fill( "Shops" );
	await screen( page ).getByRole( "button", { name: "Create group", exact: true } ).click();
	const add = screen( page ).getByRole( "button", { name: /Add format.*Shops/ } );
	await add.click();
	const box = editor( page ).getByLabel( "How the message is worded" );
	await box.fill( "Unsaved {draft}" );
	await add.click();
	await expect( box ).toHaveValue( "Unsaved {draft}" );
	await editor( page ).getByRole( "button", { name: "Cancel", exact: true } ).press( "Enter" );
	await expect( add ).toBeFocused();
} );

test( "a constructor field does not corrupt browser formats after reload", async ( { page } ) => {
	await page.goto( "/" );
	await openScreen( page );
	await screen( page ).getByRole( "button", { name: "Add format", exact: true } ).click();
	await editor( page ).getByLabel( "How the message is worded" ).fill( "Order {constructor}" );
	await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
	await expect( screen( page ).getByRole( "button", { name: "Edit “Order {constructor}”" } ) ).toBeVisible();
	await page.reload();
	await openScreen( page );
	await expect( screen( page ).getByRole( "button", { name: "Edit “Order {constructor}”" } ) ).toBeVisible();
} );

test( "deleting a group after a different device adds a format is refused", async ( { browser } ) => {
	await resetServerData();
	const first  = await openAs( browser, "editor" );
	const second = await openAs( browser, "owner" );
	try {
		await openScreen( first.page );
		await screen( first.page ).getByRole( "button", { name: "Add group", exact: true } ).click();
		await screen( first.page ).getByLabel( "Group name" ).fill( "Shops" );
		await screen( first.page ).getByRole( "button", { name: "Create group", exact: true } ).click();
		await expect( screen( first.page ).getByRole( "heading", { name: "Shops" } ) ).toBeVisible();
		await openScreen( second.page );
		await screen( first.page )
			.getByRole( "button", { name: /Delete.*Shops/ } )
			.click();
		await screen( second.page )
			.getByRole( "button", { name: /Add format.*Shops/ } )
			.click();
		await editor( second.page ).getByLabel( "How the message is worded" ).fill( "Paid RM{amount}" );
		await editor( second.page ).getByRole( "button", { name: "Save format", exact: true } ).click();
		await expect(
			screen( second.page ).getByRole( "button", { name: "Edit “Paid RM{amount}”" } )
		).toBeVisible();
		const dialog = first.page.getByRole( "dialog" );
		await dialog.getByRole( "button", { name: /Delete/ } ).click();
		await expect( dialog.getByRole( "alert" ) ).toContainText( "changed on another device" );
		await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect(
			screen( first.page ).getByRole( "button", { name: "Edit “Paid RM{amount}”" } )
		).toBeVisible();
	} finally {
		await Promise.all( [ first.context.close(), second.context.close() ] );
	}
} );

const FORMAT_STORAGE_KEY            = "general-data-dashboard.message-formats.v1";
const sampleFormat: MessageFormat   = {
	id: "f1",
	wording: "Paid {amount}",
	from: { sourceId: null, packageName: null },
	direction: "debit",
	currency: "MYR",
	merchant: null,
};
const sampleFormats: FormatDocument = {
	version: 1,
	fields: {},
	builtInOff: [],
	groups: [
		{ id: "a", name: "A", formats: [ sampleFormat ] },
		{ id: "b", name: "B", formats: [] },
	],
};

async function seedFormats( page: Page, value: FormatDocument ) {
	await page.goto( "/" );
	await page.evaluate( ( { key, value } ) => localStorage.setItem( key, JSON.stringify( value ) ), {
		key: FORMAT_STORAGE_KEY,
		value,
	} );
	await page.reload();
	await openScreen( page );
}

async function storedFormats( page: Page ): Promise<FormatDocument> {
	return page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key )! ), FORMAT_STORAGE_KEY );
}

const wordingBox = ( page: Page ) => editor( page ).getByLabel( "How the message is worded" );
async function startDraft( page: Page, wording: string ) {
	await screen( page )
		.getByRole( "button", { name: /^Add format/ } )
		.first()
		.click();
	await wordingBox( page ).fill( wording );
}
async function submitDraft( page: Page ) {
	await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
}

test( "a deliberate Number choice requires acknowledgement after another tab creates Text", async ( {
	page,
	context,
} ) => {
	const other    = await context.newPage();
	await page.goto( "/" );
	await openScreen( page );
	await other.goto( "/" );
	await openScreen( other );
	await startDraft( page, "Earned {points}" );
	await editor( page ).getByRole( "button", { name: "Number", exact: true } ).click();
	await startDraft( other, "Other {points}" );
	await editor( other ).getByRole( "button", { name: "Text", exact: true } ).click();
	await submitDraft( other );
	await expect( editor( other ) ).toHaveCount( 0 );
	await expect( editor( page ).getByRole( "alert" ) ).toContainText( "You selected Number for points" );
	await submitDraft( page );
	await expect( wordingBox( page ) ).toHaveValue( "Earned {points}" );
	expect( ( await storedFormats( page ) ).groups.flatMap( ( group ) => group.formats ).length ).toBe( 1 );
	await editor( page ).getByRole( "button", { name: "Use Text for points", exact: true } ).click();
	await expect( editor( page ).getByRole( "alert" ) ).toHaveCount( 0 );
	await submitDraft( page );
	await expect( editor( page ) ).toHaveCount( 0 );
	const document = await storedFormats( page );
	expect( document.fields.points.type ).toBe( "text" );
	expect( document.groups.flatMap( ( group ) => group.formats ).length ).toBe( 2 );
} );

test( "a delayed save does not close a replacement draft", async ( { browser } ) => {
	await resetServerData();
	const { page, context } = await openAs( browser, "editor" );
	await openScreen( page );
	let release!: () => void;
	let signal!: () => void;
	const waiting           = new Promise<void>( ( resolve ) => ( release = resolve ) );
	const sent              = new Promise<void>( ( resolve ) => ( signal = resolve ) );
	await page.route( "**/api/message-formats", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			signal();
			await waiting;
		}
		await route.continue();
	} );
	try {
		await startDraft( page, "First {amount}" );
		await submitDraft( page );
		await sent;
		await expect( wordingBox( page ) ).toBeDisabled();
		await editor( page ).getByRole( "button", { name: "Cancel", exact: true } ).click();
		await startDraft( page, "Second {merchant}" );
		await expect( wordingBox( page ) ).toHaveValue( "Second {merchant}" );
		release();
		await expect( screen( page ).getByRole( "button", { name: /^Edit .*First/ } ) ).toBeVisible();
		await expect( wordingBox( page ) ).toHaveValue( "Second {merchant}" );
	} finally {
		release();
		await context.close();
	}
} );

test( "Cancel restores the exact second opener even when wordings are identical", async ( { page } ) => {
	await seedFormats( page, {
		...sampleFormats,
		groups: [
			sampleFormats.groups[ 0 ],
			{ id: "b", name: "B", formats: [ { ...sampleFormat, id: "f2", direction: "credit" } ] },
		],
	} );
	const second = screen( page ).locator( '[data-format-opener="format:f2"]' );
	await second.press( "Enter" );
	await editor( page ).getByRole( "button", { name: "Cancel", exact: true } ).press( "Enter" );
	await expect( second ).toBeFocused();
} );

test( "a stale delete cannot erase a format that another tab moved to a different group", async ( {
	page,
	context,
} ) => {
	await seedFormats( page, sampleFormats );
	await screen( page )
		.getByRole( "button", { name: /^Delete .*Paid/ } )
		.click();
	const other  = await context.newPage();
	await other.goto( "/" );
	await openScreen( other );
	await screen( other ).locator( '[data-format-opener="format:f1"]' ).click();
	await editor( other )
		.getByRole( "button", { name: /^Group/ } )
		.click();
	await other.getByRole( "menuitemradio", { name: "B", exact: true } ).click();
	await submitDraft( other );
	await expect( editor( other ) ).toHaveCount( 0 );
	expect( ( await storedFormats( other ) ).groups[ 1 ].formats[ 0 ].id ).toBe( "f1" );
	const dialog = page.getByRole( "dialog" );
	await dialog.getByRole( "button", { name: /^Delete/ } ).click();
	await expect( dialog.getByRole( "alert" ) ).toContainText( "changed on another device" );
	expect( ( await storedFormats( page ) ).groups[ 1 ].formats[ 0 ].id ).toBe( "f1" );
} );

test( "stale group rename refuses newer name after a tab refresh", async ( { page, context } ) => {
	await seedFormats( page, sampleFormats );
	const other = await context.newPage();
	await other.goto( "/" );
	await openScreen( other );
	for ( const [ tab, name ] of [
		[ page, "Original edit" ],
		[ other, "Newer name" ],
	] as const ) {
		await screen( tab ).getByRole( "button", { name: "Rename A", exact: true } ).click();
		await screen( tab ).getByLabel( "Group name" ).fill( name );
	}
	await screen( other ).getByRole( "button", { name: "Save name", exact: true } ).click();
	await expect( screen( page ).getByRole( "button", { name: "Rename Newer name", exact: true } ) ).toBeVisible();
	await screen( page ).getByRole( "button", { name: "Save name", exact: true } ).click();
	await expect( screen( page ).getByRole( "alert" ) ).toContainText( "changed on another device" );
	expect( ( await storedFormats( page ) ).groups[ 0 ].name ).toBe( "Newer name" );
} );

test( "ambiguous spaced currency stays unmatched while valid comma grouping retains USD", async ( { page } ) => {
	await page.goto( "/" );
	await openScreen( page );
	await startDraft( page, "Paid {merchant} USD{amount}" );
	const trial = editor( page ).getByLabel( "Try it on a message" );
	await trial.fill( "Paid Shop USD 1 234.56" );
	await expect( editor( page ).getByRole( "status" ) ).toContainText(
		/doesn.t fit|needs a number|The message goes on|The message has no|The format says/
	);
	await expect( editor( page ).getByRole( "status" ) ).not.toContainText( "It fits" );
	await trial.fill( "Paid Shop 7 USD 1,234.56" );
	await expect( editor( page ).getByRole( "status" ) ).toContainText( "USD" );
	await expect( editor( page ).getByRole( "status" ) ).toContainText( "1234.56" );
} );

test( "completion of an old edit does not close a reopened editor for the same ID", async ( { browser } ) => {
	await resetServerData();
	const { page, context } = await openAs( browser, "editor" );
	await openScreen( page );
	await startDraft( page, "Original {amount}" );
	await submitDraft( page );
	await expect( editor( page ) ).toHaveCount( 0 );
	const edit              = screen( page ).locator( 'button[data-format-opener^="format:"]' );
	await edit.click();
	await wordingBox( page ).fill( "First edit {amount}" );
	let release!: () => void;
	let signal!: () => void;
	const waiting           = new Promise<void>( ( resolve ) => ( release = resolve ) );
	const sent              = new Promise<void>( ( resolve ) => ( signal = resolve ) );
	await page.route( "**/api/message-formats", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			signal();
			await waiting;
		}
		await route.continue();
	} );
	try {
		await submitDraft( page );
		await sent;
		await editor( page ).getByRole( "button", { name: "Cancel", exact: true } ).click();
		await edit.click();
		await wordingBox( page ).fill( "Second edit {amount}" );
		const response = page.waitForResponse(
			( value ) => value.url().endsWith( "/api/message-formats" ) && value.request().method() === "PUT"
		);
		release();
		await response;
		await expect( wordingBox( page ) ).toHaveValue( "Second edit {amount}" );
	} finally {
		release();
		await context.close();
	}
} );

test( "Invalid v1 money stays visible and survives unrelated saves", async ( { page } ) => {
	const invalid = { ...sampleFormat, wording: "Paid{amount} {merchant}" };
	const fixture = { ...sampleFormats, groups: [ { id: "a", name: "A", formats: [ invalid ] } ] };
	await seedFormats( page, fixture );
	await expect( screen( page ).getByText( /Needs review\./ ) ).toBeVisible();
	expect( await storedFormats( page ) ).toEqual( fixture );
	await startDraft( page, "Paid {merchant} {points} {amount}" );
	await submitDraft( page );
	await expect( editor( page ).getByRole( "alert" ) ).toContainText( "Separate Amount" );
	await wordingBox( page ).fill( "Paid {text} via{amount} {merchant}" );
	await submitDraft( page );
	await expect( editor( page ).getByRole( "alert" ) ).toContainText( "Separate Amount" );
	await wordingBox( page ).fill( "Sent to {merchant}" );
	await submitDraft( page );
	await expect( editor( page ) ).toHaveCount( 0 );
	await page.reload();
	await openScreen( page );
	expect( ( await storedFormats( page ) ).groups.flatMap( ( group ) => group.formats ) ).toContainEqual( invalid );
	await screen( page ).getByText( "Compare recent messages and back up formats" ).click();
	await expect( screen( page ).getByText( "Download current formats" ) ).toBeVisible();
} );

test( "Glued currency is rejected in the editor, then a separated SGD amount saves correctly", async ( {
	page,
	request,
} ) => {
	await request.post( RECEIVER + "add", { data: { title: "Ambiguous currency", text: "PaidS$5" } } );
	await request.post( RECEIVER + "add", { data: { title: "Clear currency", text: "Paid S$5" } } );
	await page.goto( "/" );
	await connect( page );
	await openScreen( page );
	await startDraft( page, "PaidS" + "$" + "{amount}" );
	const trial = editor( page ).getByLabel( "Try it on a message" );
	await trial.fill( "PaidS$5" );
	await expect( editor( page ).getByRole( "status" ) ).not.toContainText( "It fits" );
	await submitDraft( page );
	await expect( editor( page ).getByRole( "alert" ) ).toContainText( "Separate Amount" );
	await wordingBox( page ).fill( "Paid S" + "$" + "{amount}" );
	await trial.fill( "Paid S$5" );
	await expect( editor( page ).getByRole( "status" ) ).toContainText( "SGD 5.00" );
	await submitDraft( page );
	await screen( page ).getByRole( "button", { name: "Open the view", exact: true } ).click();
	for ( const reload of [ false, true ] ) {
		if ( reload ) {
			await page.reload();
		}
		const table = liveCard( page ).getByRole( "table" );
		const col   = await table
			.getByRole( "columnheader", { name: "Amount", exact: true } )
			.evaluate( ( cell: HTMLTableCellElement ) => cell.cellIndex );
		await expect(
			table
				.getByRole( "row" )
				.filter( { has: page.getByRole( "cell", { name: "Clear currency", exact: true } ) } )
				.getByRole( "cell" )
				.nth( col )
		).toHaveText( "SGD 5.00" );
		await expect(
			table
				.getByRole( "row" )
				.filter( { has: page.getByRole( "cell", { name: "Ambiguous currency", exact: true } ) } )
				.getByRole( "cell" )
				.nth( col )
		).toHaveText( "\u2014" );
	}
} );

test( "Migration preview compares actual release results and retains the saved document", async ( {
	page,
	request,
} ) => {
	const fixture: FormatDocument = {
		...sampleFormats,
		groups: [
			{
				id: "a",
				name: "A",
				formats: [
					{ ...sampleFormat, wording: "Paid {merchant} RM{amount}", currency: null },
					{ ...sampleFormat, id: "f2", wording: "Paid {merchant},{amount}" },
				],
			},
		],
	};
	await request.post( RECEIVER + "add", {
		data: { title: "Lost payment", text: "Paid Shop RM1.005 balance RM900" },
	} );
	await request.post( RECEIVER + "add", { data: { title: "Retained payment", text: "Paid Shop 7,12.50" } } );
	await page.goto( "/" );
	await page.evaluate( ( { key, value } ) => localStorage.setItem( key, JSON.stringify( value ) ), {
		key: FORMAT_STORAGE_KEY,
		value: fixture,
	} );
	await page.reload();
	await connect( page );
	await openScreen( page );
	await screen( page ).getByText( "Compare recent messages and back up formats" ).click();
	const lost                    = screen( page ).locator( "summary" ).filter( { hasText: "Lost payment" } );
	const kept                    = screen( page ).locator( "summary" ).filter( { hasText: "Retained payment" } );
	await expect( lost ).toContainText( "Changed" );
	await expect( kept ).toContainText( "Unchanged" );
	await lost.click();
	await expect( lost.locator( ".." ) ).toContainText( "900.00" );
	await expect( lost.locator( ".." ) ).toContainText( "No format matched" );
	expect( await storedFormats( page ) ).toEqual( fixture );
} );
