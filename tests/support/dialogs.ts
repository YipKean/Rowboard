import { expect, type Page } from "@playwright/test";

/**
 * Waits for a closing dialog to leave. It blocks the page until its exit ends, but `fill`, `focus`
 * and key presses do not wait for that the way a click does.
 */
export async function dialogsClosed( page: Page ) {
	await expect( page.locator( "dialog[open]" ) ).toHaveCount( 0 );
}
