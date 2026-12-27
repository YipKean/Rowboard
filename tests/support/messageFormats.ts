import { expect, type Browser, type Page } from "@playwright/test";
import { serverOrigin, signInAs } from "./serverViews";
import type { TestRole } from "./accounts";

export const RECEIVER = "http://127.0.0.1:3100/__test/";
export const RECEIPT  = "Paid RM18.90 at Kopi Corner. You earned 19 points";

export const liveCard = ( page: Page ) => page.locator( 'section[data-dataset-id="notifications"]' );
export const screen   = ( page: Page ) => page.getByRole( "region", { name: "Message formats", exact: true } );
export const editor   = ( page: Page ) => screen( page ).getByRole( "form", { name: /^(New|Edit) format$/ } );

export async function connect( page: Page ) {
	await liveCard( page ).getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	const dialog = page.getByRole( "dialog", { name: "Live connection", exact: true } );
	await dialog.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await dialog.getByRole( "button", { name: /^Connect/ } ).click();
	await expect( dialog ).toHaveCount( 0 );
	await expect( liveCard( page ).getByText( "Kopi Corner" ).filter( { visible: true } ).first() ).toBeVisible();
}

export async function openScreen( page: Page ) {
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

export async function openAs( browser: Browser, role: TestRole ) {
	const context = await browser.newContext( { baseURL: serverOrigin } );
	await signInAs( context.request, role );
	const page    = await context.newPage();
	await page.goto( "/" );
	return { context, page };
}

/** Keeps every save of the formats waiting. `sent` resolves once one has left the page. */
export async function holdSaves( page: Page, failure?: number ) {
	let release!: () => void;
	let signal!: () => void;
	const waiting = new Promise<void>( ( resolve ) => ( release = resolve ) );
	const sent    = new Promise<void>( ( resolve ) => ( signal = resolve ) );
	await page.route( "**/api/message-formats", async ( route ) => {
		if ( route.request().method() === "PUT" ) {
			signal();
			await waiting;
			if ( failure ) {
				await route.fulfill( { status: failure } );
				return;
			}
		}
		await route.continue();
	} );
	return { sent, release };
}
