import { expect, test, type Page } from "@playwright/test";
import type { FormatDocument } from "@/lib/messageFormats/document";
import {
	connect,
	editor,
	holdSaves,
	liveCard,
	openAs,
	openScreen,
	RECEIPT,
	RECEIVER,
	screen,
} from "../support/messageFormats";
import { resetServerData } from "../support/serverViews";

// Numbers a format must not guess at, and saves that end after the person has moved on.

const action    = ( page: Page, name: string | RegExp ) => screen( page ).getByRole( "button", { name, exact: true } );
const groupName = ( page: Page ) => screen( page ).getByLabel( "Group name" );

async function addGroup( page: Page, name: string ) {
	await action( page, "Add group" ).click();
	await groupName( page ).fill( name );
	await action( page, "Create group" ).click();
	await expect( action( page, `Rename ${ name }` ) ).toBeVisible();
}

async function tryWording( page: Page, wording: string ) {
	await page.goto( "/" );
	await openScreen( page );
	await action( page, "Add format" ).click();
	await editor( page ).getByLabel( "How the message is worded" ).fill( wording );
	return {
		trial: editor( page ).getByLabel( "Try it on a message" ),
		status: editor( page ).getByRole( "status" ),
		number: editor( page ).getByRole( "button", { name: "Number", exact: true } ),
	};
}

test.beforeEach( async ( { request } ) => {
	await request.post( `${ RECEIVER }reset` );
	await request.post( `${ RECEIVER }add`, { data: { title: "Payment", text: RECEIPT } } );
} );

test( "an unclear foreign amount stays unread in the preview and in the live table", async ( {
	page,
	request,
} ) => {
	const text  = "Paid via Shop USD 1 234.56";
	const clear = "Paid via Shop USD 1,234.56";
	await request.post( `${ RECEIVER }add`, { data: { title: "Unclear", text } } );
	await request.post( `${ RECEIVER }add`, { data: { title: "Clear", text: clear } } );
	await page.goto( "/" );
	await connect( page );
	await openScreen( page );
	await action( page, "Add format" ).click();
	await editor( page ).getByLabel( "How the message is worded" ).fill( "Paid {text} {merchant} USD{amount}" );
	const trial = editor( page ).getByLabel( "Try it on a message" );
	await trial.fill( text );
	await expect( editor( page ).getByRole( "status" ) ).toContainText( "needs a number" );
	await trial.fill( clear );
	await expect( editor( page ).getByRole( "status" ) ).toContainText( "USD 1234.56" );
	await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
	await action( page, "Open the view" ).click();
	await checkAmount( page, "Clear", "USD 1234.56" );
	await checkAmount( page, "Unclear", "—" );
} );

test( "a sign between a currency and its amount leaves the message unread", async ( { page } ) => {
	const { trial, status } = await tryWording( page, "Paid {merchant} USD{amount}" );
	for ( const text of [ "Paid Shop USD -1 234.56", "Paid Shop USD + 12.50" ] ) {
		await trial.fill( text );
		await expect( status ).toContainText( `needs a number, but the message says “${ text.slice( 14 ) }”` );
	}
	await trial.fill( "Paid Shop USD 12.50" );
	await expect( status ).toContainText( "USD 12.50" );
} );

test( "a custom number refuses wrong grouping and reads the right one", async ( { page } ) => {
	const { trial, status, number } = await tryWording( page, "Earned {merchant},{points}" );
	await number.click();
	await trial.fill( "Earned Shop,1,23.00" );
	await expect( status ).toContainText( "needs a number, but the message says “1,23.00”" );
	await trial.fill( "Earned Shop,1,234" );
	await expect( status ).toContainText( "It fits" );
	await expect( status ).toContainText( "1234" );
	await trial.fill( "Earned Shop7,23.00" );
	await expect( status ).toContainText( "It fits" );
	await expect( status ).toContainText( "23" );
} );

test( "fixed words after a whole amount can start with three digits", async ( { page } ) => {
	const { trial, status } = await tryWording( page, "Paid USD{amount} 100% cashback" );
	for ( const amount of [ "10.00", "10" ] ) {
		await trial.fill( `Paid USD ${ amount } 100% cashback` );
		await expect( status ).toContainText( "USD 10.00" );
	}
	await trial.fill( "Paid USD 1 234 100% cashback" );
	await expect( status ).not.toContainText( "It fits" );
} );

test( "a number field after a whole amount can have three digits", async ( { page } ) => {
	const { trial, status, number } = await tryWording( page, "Paid USD{amount} points {points}" );
	await number.click();
	for ( const points of [ "99", "100" ] ) {
		await trial.fill( `Paid USD 10 points ${ points }` );
		await expect( status ).toContainText( "USD 10.00" );
		await expect( status ).toContainText( points );
	}
} );

test( "a second Rename click keeps the draft and the name it started from", async ( { page, context } ) => {
	await page.goto( "/" );
	await openScreen( page );
	await addGroup( page, "Shops" );
	await action( page, "Rename Shops" ).click();
	await groupName( page ).fill( "Old draft" );
	const other = await context.newPage();
	await other.goto( "/" );
	await openScreen( other );
	await action( other, "Rename Shops" ).click();
	await groupName( other ).fill( "Newer name" );
	await action( other, "Save name" ).click();
	await action( page, "Rename Newer name" ).click();
	await expect( groupName( page ) ).toHaveValue( "Old draft" );
	await expect( groupName( page ) ).toBeFocused();
	await action( page, "Save name" ).click();
	await expect( screen( page ).getByRole( "alert" ) ).toContainText( "changed on another device" );
	await expect( action( page, "Rename Newer name" ) ).toBeVisible();
	// Starting again is a choice, and then the newer name is the one being changed.
	await action( page, "Cancel" ).click();
	await action( page, "Rename Newer name" ).click();
	await expect( groupName( page ) ).toHaveValue( "Newer name" );
	await groupName( page ).fill( "Latest" );
	await action( page, "Save name" ).click();
	await expect( action( page, "Rename Latest" ) ).toBeVisible();
} );

test( "an earlier group save, done or failed, leaves the form opened after it alone", async ( { browser } ) => {
	for ( const outcome of [ "done", "failed" ] ) {
		await resetServerData();
		const { page, context } = await openAs( browser, "editor" );
		try {
			await openScreen( page );
			const { sent, release } = await holdSaves( page );
			await action( page, "Add group" ).click();
			await groupName( page ).fill( "First" );
			await action( page, "Create group" ).click();
			await sent;
			await action( page, "Cancel" ).click();
			await action( page, "Add group" ).click();
			await groupName( page ).fill( "Second" );
			if ( outcome === "failed" ) {
				await context.clearCookies();
			}
			const answered          = page.waitForResponse( ( response ) => response.request().method() === "PUT" );
			release();
			expect( ( await answered ).ok() ).toBe( outcome === "done" );
			await expect( action( page, "Rename First" ) ).toHaveCount( outcome === "done" ? 1 : 0 );
			await expect( groupName( page ) ).toHaveValue( "Second" );
			await expect( groupName( page ) ).toBeFocused();
			await expect( screen( page ).getByRole( "alert" ) ).toHaveCount( 0 );
		} finally {
			await context.close();
		}
	}
} );

test( "an earlier rename leaves a reopened form alone", async ( { browser } ) => {
	await resetServerData();
	const { page, context } = await openAs( browser, "editor" );
	try {
		await openScreen( page );
		await addGroup( page, "Shops" );
		const { sent, release } = await holdSaves( page );
		await action( page, "Rename Shops" ).click();
		await groupName( page ).fill( "First" );
		await action( page, "Save name" ).click();
		await sent;
		await action( page, "Cancel" ).click();
		await action( page, "Rename Shops" ).click();
		await groupName( page ).fill( "Second" );
		release();
		await expect( action( page, "Rename First" ) ).toBeVisible();
		await expect( groupName( page ) ).toHaveValue( "Second" );
	} finally {
		await context.close();
	}
} );

test( "a slow group save is sent once, however often it is submitted", async ( { browser } ) => {
	await resetServerData();
	const { page, context } = await openAs( browser, "editor" );
	try {
		await openScreen( page );
		const { sent, release } = await holdSaves( page );
		await action( page, "Add group" ).click();
		await groupName( page ).fill( "Once" );
		await action( page, "Create group" ).click();
		await sent;
		await groupName( page ).press( "Enter" );
		release();
		await expect( groupName( page ) ).toHaveCount( 0 );
		// A second save would have been queued behind the first, ahead of this one.
		await page.unroute( "**/api/message-formats" );
		await addGroup( page, "Last" );
		await expect( action( page, "Rename Once" ) ).toHaveCount( 1 );
	} finally {
		await context.close();
	}
} );

test( "an earlier new field leaves the form opened after it alone", async ( { browser } ) => {
	await resetServerData();
	const { page, context } = await openAs( browser, "editor" );
	try {
		await openScreen( page );
		const { sent, release } = await holdSaves( page );
		const field             = page.getByLabel( "Field name" );
		await page.getByRole( "button", { name: "New field", exact: true } ).click();
		await field.fill( "first" );
		await page.getByRole( "button", { name: "Add field", exact: true } ).click();
		await sent;
		const panel             = page.getByRole( "complementary", { name: "Fields", exact: true } );
		await panel.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await page.getByRole( "button", { name: "New field", exact: true } ).click();
		await field.fill( "second" );
		release();
		await expect( panel.getByRole( "button", { name: "{first}", exact: true } ) ).toBeVisible();
		await expect( field ).toHaveValue( "second" );
		await expect( editor( page ) ).toHaveCount( 0 );
	} finally {
		await context.close();
	}
} );

test( "an earlier delete leaves the dialog opened after it alone", async ( { browser } ) => {
	await resetServerData();
	const { page, context } = await openAs( browser, "editor" );
	try {
		await openScreen( page );
		await addGroup( page, "Alpha" );
		await addGroup( page, "Beta" );
		const { sent, release } = await holdSaves( page );
		const dialog            = page.getByRole( "dialog" );
		await action( page, "Delete Alpha" ).click();
		await dialog.getByRole( "button", { name: "Delete group", exact: true } ).click();
		await sent;
		await dialog.getByRole( "button", { name: "Cancel", exact: true } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await action( page, "Delete Beta" ).click();
		await expect( dialog ).toContainText( "Delete Beta?" );
		release();
		await expect( page.locator( "h4", { hasText: "Alpha" } ) ).toHaveCount( 0 );
		await expect( dialog ).toContainText( "Delete Beta?" );
	} finally {
		await context.close();
	}
} );

test( "the server's 409 to a stale delete keeps a format that moved to another group", async ( { browser } ) => {
	await resetServerData();
	const first  = await openAs( browser, "owner" );
	const second = await openAs( browser, "editor" );
	try {
		await openScreen( first.page );
		await addGroup( first.page, "One" );
		await addGroup( first.page, "Two" );
		await action( first.page, "Add format to One" ).click();
		await editor( first.page ).getByLabel( "How the message is worded" ).fill( "Paid {amount}" );
		await editor( first.page ).getByRole( "button", { name: "Save format", exact: true } ).click();
		await action( first.page, "Delete “Paid {amount}”" ).click();
		await openScreen( second.page );
		await action( second.page, "Edit “Paid {amount}”" ).click();
		await editor( second.page )
			.getByRole( "button", { name: /^Group/ } )
			.click();
		await second.page.getByRole( "menuitemradio", { name: "Two", exact: true } ).click();
		await editor( second.page ).getByRole( "button", { name: "Save format", exact: true } ).click();
		await expect( editor( second.page ) ).toHaveCount( 0 );
		const answers: number[]       = [];
		first.page.on( "response", ( response ) => {
			if ( response.request().method() === "PUT" && response.url().endsWith( "/api/message-formats" ) ) {
				answers.push( response.status() );
			}
		} );
		const dialog                  = first.page.getByRole( "dialog" );
		await dialog.getByRole( "button", { name: "Delete format", exact: true } ).click();
		await expect( dialog.getByRole( "alert" ) ).toContainText( "changed on another device" );
		expect( answers ).toEqual( [ 409 ] );
		const stored                  = await first.context.request.get( "/api/message-formats" );
		const formats: FormatDocument = ( await stored.json() ).formats;
		expect( formats.groups.map( ( group ) => group.formats.length ) ).toEqual( [ 0, 1 ] );
	} finally {
		await Promise.all( [ first.context.close(), second.context.close() ] );
	}
} );

test( "a late new field never writes into a changed format draft", async ( { browser } ) => {
	for ( const target of [ "none", "replaced", "edited", "unchanged" ] ) {
		await resetServerData();
		const { page, context } = await openAs( browser, "editor" );
		try {
			await openScreen( page );
			const wording           = editor( page ).getByLabel( "How the message is worded" );
			if ( target !== "none" ) {
				await action( page, "Add format" ).click();
				await wording.fill( "First {amount}" );
			}
			const { sent, release } = await holdSaves( page );
			try {
				await action( page, "New field" ).click();
				await page.getByLabel( "Field name" ).fill( "bonus" );
				await action( page, "Add field" ).click();
				await sent;
				if ( target === "replaced" ) {
					await editor( page ).getByRole( "button", { name: "Cancel", exact: true } ).click();
				}
				if ( target === "none" || target === "replaced" ) {
					await action( page, "Add format" ).click();
				}
				if ( target !== "unchanged" ) {
					await wording.fill( "Second {merchant}" );
				}
				const answered = page.waitForResponse( ( response ) => response.request().method() === "PUT" );
				release();
				expect( ( await answered ).status() ).toBe( 200 );
				await expect( action( page, "New field" ) ).toBeVisible();
				const server   = ( await ( await context.request.get( "/api/message-formats" ) ).json() ) as {
					formats: FormatDocument;
				};
				expect( server.formats.fields.bonus ).toBeTruthy();
				if ( target === "unchanged" ) {
					await expect( wording ).toHaveValue( /\{bonus\}/ );
				} else {
					await expect( wording ).toHaveValue( "Second {merchant}" );
				}
			} finally {
				release();
			}
		} finally {
			await context.close();
		}
	}
} );

for ( const [ name, wording, probe, control, good, expected ] of [
	[
		"intervening Number",
		"Paid {merchant} {points} RM{amount}",
		"Paid Shop USD1.005 balance 100 RM900",
		"Paid Shop 100 RM1,234.56",
		"MYR 1234.56",
		null,
	],
	[
		"compound comma",
		"Paid:{merchant},RM{amount}",
		"Paid:USD1,23,RM900",
		"Paid:Shop,RM1,234.56",
		"MYR 1234.56",
		"MYR 900.00",
	],
	[
		"digit-ending merchant",
		"Paid {merchant},{amount}",
		"Paid Shop 7,12.50",
		"Paid Shop,19.50",
		"MYR 19.50",
		"MYR 12.50",
	],
	[
		"padded amount",
		"Paid USD{amount} at {merchant}",
		"Paid USD 01 234.56 at Shop",
		"Paid USD 1,234.56 at Shop",
		"USD 1234.56",
		null,
	],
	[
		"mixed separators",
		"Paid USD{amount} at {merchant}",
		"Paid USD 1,234 567.89 at Shop",
		"Paid USD 1,234.56 at Shop",
		"USD 1234.56",
		null,
	],
	[
		"signed payment",
		"Paid {merchant} USD{amount}",
		"Paid USD -12.50 balance RM900",
		"Paid Shop USD 12.50",
		"USD 12.50",
		null,
	],
] as const ) {
	test( `preview and live row respect the numeric boundary: ${ name }`, async ( { page, request } ) => {
		await request.post( `${ RECEIVER }add`, { data: { title: "Probe", text: probe } } );
		await request.post( `${ RECEIVER }add`, { data: { title: "Control", text: control } } );
		await page.goto( "/" );
		await connect( page );
		await openScreen( page );
		await action( page, "Add format" ).click();
		await editor( page ).getByLabel( "How the message is worded" ).fill( wording );
		const trial  = editor( page ).getByLabel( "Try it on a message" );
		const status = editor( page ).getByRole( "status" );
		if ( wording.includes( "{points}" ) ) {
			await editor( page ).getByRole( "button", { name: "Number", exact: true } ).click();
		}
		await trial.fill( probe );
		if ( expected ) {
			await expect( status ).toContainText( "It fits" );
		} else {
			await expect( status ).not.toContainText( "It fits" );
		}
		await trial.fill( control );
		if ( wording.includes( "{points}" ) ) {
			await expect( status ).toContainText( "100" );
			await expect( status ).toContainText( "Shop" );
		}
		await expect( status ).toContainText( "It fits" );
		await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
		await action( page, "Open the view" ).click();
		await checkAmount( page, "Control", good );
		await checkAmount( page, "Probe", expected ?? "\u2014" );
		await page.reload();
		await checkAmount( page, "Control", good );
		await checkAmount( page, "Probe", expected ?? "\u2014" );
	} );
}

async function checkAmount( page: Page, title: string, value: string ) {
	const table  = liveCard( page ).getByRole( "table" );
	const header = table.getByRole( "columnheader", { name: "Amount", exact: true } );
	const column = await header.evaluate( ( cell: HTMLTableCellElement ) => cell.cellIndex );
	const row    = table.getByRole( "row" ).filter( { has: page.getByRole( "cell", { name: title, exact: true } ) } );
	await expect( row.getByRole( "cell" ).nth( column ) ).toHaveText( value );
}

for ( const [ prefix, messages ] of [
	[ "Paid:", [ "-USD12.50 balance RM900", "-USD 12.50 balance RM900", "USD -12.50 balance RM900" ] ],
	[ "Paid/", [ "+US$12.50 balance RM900", "\u2212USD12.50 balance RM900" ] ],
	[
		"Paid ",
		[
			"USD \u221212.50 balance RM900",
			"\u2212USD12.50 balance RM900",
			"USD 12.50- balance RM900",
			"USD (12.50) balance RM900",
			"(USD 12.50) balance RM900",
			"USD 1.234.567,89 balance RM900",
		],
	],
] as const ) {
	test( `invalid money stays unread in preview and the saved Amount column after ${ JSON.stringify( prefix ) }`, async ( {
		page,
		request,
	} ) => {
		const samples = [
			...messages,
			"USD1.005 balance RM900",
			"USD12.345 balance RM900",
			"USD1,23 balance RM900",
			"USD 1.005 balance RM900",
			"Shop USD1.005 balance RM900",
		].map( ( text, index ) => ( { title: `Payment ${ index + 1 }`, text: prefix + text } ) );
		const control = { title: "Valid payment", text: `${ prefix }+60 12-3456 Shop USD 1,234.56` };
		for ( const data of [ ...samples, control ] ) {
			await request.post( `${ RECEIVER }add`, { data } );
		}
		await page.goto( "/" );
		await connect( page );
		await openScreen( page );
		await action( page, "Add format" ).click();
		await editor( page ).getByLabel( "How the message is worded" ).fill( `${ prefix }{merchant} USD{amount}` );
		const trial   = editor( page ).getByLabel( "Try it on a message" );
		const status  = editor( page ).getByRole( "status" );
		for ( const { text } of samples ) {
			await trial.fill( text );
			await expect( status.locator( "p" ) ).toHaveText( /needs a number|doesn.t fit|goes on/ );
			await expect( status.getByRole( "definition" ) ).toHaveCount( 0 );
		}
		await trial.fill( control.text );
		await expect( status.getByRole( "definition" ).filter( { hasText: "USD 1234.56" } ) ).toBeVisible();
		await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
		await action( page, "Open the view" ).click();
		await checkAmount( page, control.title, "USD 1234.56" );
		for ( const { title } of samples ) {
			await checkAmount( page, title, "\u2014" );
		}
	} );
}

test( "an explicit total can follow signed text in preview and the saved Amount column", async ( {
	page,
	request,
} ) => {
	const title = "Deliberate total";
	const text  = "Paid:\u2212USD12.50 total RM900";
	await request.post( RECEIVER + "add", { data: { title, text } } );
	await page.goto( "/" );
	await connect( page );
	await openScreen( page );
	await action( page, "Add format" ).click();
	await editor( page ).getByLabel( "How the message is worded" ).fill( "Paid:{merchant} total RM{amount}" );
	await editor( page ).getByLabel( "Try it on a message" ).fill( text );
	await expect(
		editor( page ).getByRole( "status" ).getByRole( "definition" ).filter( { hasText: "MYR 900.00" } )
	).toBeVisible();
	await editor( page ).getByRole( "button", { name: "Save format", exact: true } ).click();
	await action( page, "Open the view" ).click();
	await checkAmount( page, title, "MYR 900.00" );
} );

for ( const status of [ 200, 503 ] ) {
	test( `new field type stays fixed during a pending save that returns ${ status }`, async ( { browser } ) => {
		await resetServerData();
		const { page, context } = await openAs( browser, "editor" );
		const endpoint          = "/api/message-formats";
		const receiveSave       = () =>
			page.waitForResponse(
				( response ) => response.url().endsWith( endpoint ) && response.request().method() === "PUT"
			);
		const storedType        = async () => {
			const response = await context.request.get( endpoint );
			expect( response.status() ).toBe( 200 );
			const server   = ( await response.json() ) as { formats: FormatDocument | null };
			return server.formats?.fields.units?.type;
		};
		const hold              = await holdSaves( page, status === 503 ? status : undefined );
		try {
			await openScreen( page );
			await action( page, "New field" ).click();
			await page.getByLabel( "Field name" ).fill( "units" );
			const kind   = screen( page ).getByRole( "group", { name: "Kind of value" } );
			const text   = kind.getByRole( "button", { name: "Text", exact: true } );
			const number = kind.getByRole( "button", { name: "Number", exact: true } );
			await action( page, "Add field" ).click();
			await hold.sent;
			await expect( text ).toBeDisabled();
			await expect( number ).toBeDisabled();
			await expect( text ).toHaveAttribute( "aria-pressed", "true" );
			await expect( number ).toHaveAttribute( "aria-pressed", "false" );

			const answer = receiveSave();
			hold.release();
			expect( ( await answer ).status() ).toBe( status );
			if ( status === 200 ) {
				await expect( kind ).toHaveCount( 0 );
				expect( await storedType() ).toBe( "text" );
				return;
			}
			await expect( screen( page ).getByRole( "alert" ) ).toBeVisible();
			await expect( text ).toBeEnabled();
			await expect( number ).toBeEnabled();
			expect( await storedType() ).toBeUndefined();

			await page.unroute( "**/api/message-formats" );
			await number.click();
			await expect( number ).toHaveAttribute( "aria-pressed", "true" );
			const retry = receiveSave();
			await action( page, "Add field" ).click();
			expect( ( await retry ).status() ).toBe( 200 );
			await expect( kind ).toHaveCount( 0 );
			expect( await storedType() ).toBe( "number" );
		} finally {
			hold.release();
			await context.close();
		}
	} );
}
