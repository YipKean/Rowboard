import { expect, test, type Locator, type Page } from "@playwright/test";

async function choose( page: Page, scope: Locator, label: string, option: string ) {
	await scope.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function addBooleanChart( page: Page ) {
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const editor = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, editor, "Dataset", "Boolean flags" );
	await choose( page, editor, "X axis", "segment" );
	await choose( page, editor, "Y axis", "Count records" );
	await editor.getByRole( "button", { name: "Add filter", exact: true } ).click();
	await choose( page, editor, "Filter 1 field", "enabled" );
	await choose( page, editor, "Filter 1 value", "Is true" );
	await editor.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await expect( editor ).toHaveCount( 0 );
}

function chartPanel( page: Page ) {
	return page.locator( "[data-chart-id]" ).first();
}

async function openChartEditor( page: Page ) {
	const panel = chartPanel( page );
	await panel.getByRole( "button", { name: "Edit chart", exact: true } ).click();
	return page.getByRole( "dialog", { name: "Edit chart", exact: true } );
}

async function saveView( page: Page ) {
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
}

test( "Boolean chart filters save and reopen with both values", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Save view", exact: true } ) ).toBeEnabled();
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const importDialog = page.getByRole( "dialog" );
	await importDialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( {
		name: "Boolean flags.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( [
				{ segment: "enabled row", enabled: true },
				{ segment: "disabled row", enabled: false },
			] )
		),
	} );
	await importDialog.getByRole( "button", { name: "Import and add table", exact: true } ).click();
	await addBooleanChart( page );
	await saveView( page );
	await page.reload();
	await expect( page.locator( "[data-chart-id]" ) ).toHaveCount( 1 );

	let editor  = await openChartEditor( page );
	const value = editor.getByRole( "button", { name: /^Filter 1 value:/ } );
	await expect( value ).toHaveAccessibleName( "Filter 1 value: Is true" );
	await choose( page, editor, "Filter 1 value", "Is false" );
	await editor.getByRole( "button", { name: "Save chart", exact: true } ).click();
	await saveView( page );
	await page.reload();
	await expect( page.locator( "[data-chart-id]" ) ).toHaveCount( 1 );

	editor = await openChartEditor( page );
	await expect( editor.getByRole( "button", { name: /^Filter 1 value:/ } ) ).toHaveAccessibleName(
		"Filter 1 value: Is false"
	);
} );
