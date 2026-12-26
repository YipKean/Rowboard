import { expect, test, type Browser, type Page } from "@playwright/test";
import { resetServerData, serverOrigin, signInAs } from "../support/serverViews";
import type { TestRole } from "../support/accounts";

const RECEIVER = "http://127.0.0.1:3100/__test/";
const RECEIPT  = "Paid RM18.90 at Kopi Corner. You earned 19 points";
const WORDING  = "Paid RM{amount} at {merchant}. You earned {points} points";

const liveCard = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications"]' );
const screen   = ( page: Page ) => page.getByRole( "region", { name: "Message formats", exact: true } );
const editor   = ( page: Page ) => screen( page ).getByRole( "form", { name: /^(New|Edit) format$/ } );

async function connect( page: Page ) {
	await liveCard( page ).getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	const dialog = page.getByRole( "dialog", { name: "Live connection", exact: true } );
	await dialog.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await dialog.getByRole( "button", { name: /^Connect/ } ).click();
	await expect( dialog ).toHaveCount( 0 );
	await expect( liveCard( page ).getByText( "Kopi Corner" ).filter( { visible: true } ).first() ).toBeVisible();
}

async function openScreen( page: Page ) {
	const link = page.getByRole( "button", { name: "Message formats", exact: true } );
	const menu = page.getByRole( "button", { name: "Menu", exact: true } );
	// A phone keeps the sidebar behind the menu button. One of the two shows once the page has loaded.
	await expect( link.or( menu ).filter( { visible: true } ).first() ).toBeVisible();
	if ( !( await link.isVisible() ) ) {
		await menu.click();
	}
	await link.click();
	await expect( screen( page ) ).toBeVisible();
}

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

async function openAs( browser: Browser, role: TestRole ) {
	const context = await browser.newContext( { baseURL: serverOrigin } );
	await signInAs( context.request, role );
	const page    = await context.newPage();
	await page.goto( "/" );
	return { context, page };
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
		await replaceWords( page, "18.90", "amount" );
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
