import type { Page } from "@playwright/test";

/** Picks what to add from the toolbar's one Add menu. */
export async function addFromMenu( page: Page, choice: "Summary card" | "Chart" | "Table" ) {
	await page.getByRole( "button", { name: "Add", exact: true } ).click();
	await page.getByRole( "menuitem", { name: choice, exact: true } ).click();
}
