import { test, expect } from "@playwright/test";

test.use( { locale: "fr-FR", reducedMotion: "reduce" } );

test( "shared controls use the resolved English locale in a French browser", async ( { page } ) => {
	const response = await page.goto( "/prototypes/transaction-review" );

	expect( response ).not.toBeNull();
	const html = await response!.text();
	expect( html ).toContain( '<html lang="en">' );
	await expect( page.locator( "html" ) ).toHaveAttribute( "lang", "en" );
	await expect( page ).toHaveTitle( "Rowboard" );

	await page.getByRole( "button", { name: "Add field", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Add field" } );
	await expect( dialog ).toBeVisible();
	await expect( dialog.getByRole( "button", { name: "Close add field", exact: true } ) ).toBeVisible();

	const fieldType = dialog.getByRole( "button", { name: "Field type: Text", exact: true } );
	await fieldType.click();
	await expect( page.getByRole( "menuitemradio", { name: "Single select", exact: true } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( fieldType ).toBeFocused();
} );
