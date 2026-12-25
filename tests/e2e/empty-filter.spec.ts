import { expect, test, type Locator, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";

async function choose( page: Page, scope: Locator, label: string, option: string ) {
	await scope.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

// Three receipts: Smart Lookup gives the two cafes a category and leaves the third without one.
async function addReceipts( page: Page ) {
	await page.goto( "/" );
	await expect( page.getByRole( "button", { name: "Save view", exact: true } ) ).toBeEnabled();
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const importer = page.getByRole( "dialog" );
	await importer.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( {
		name: "Receipts.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( [
				{ code: "A-001", merchant: "Corner Cafe" },
				{ code: "A-002", merchant: "Cafe Avenue" },
				{ code: "A-003", merchant: "Unknown shop" },
			] )
		),
	} );
	await importer.getByRole( "button", { name: "Import and add table", exact: true } ).click();
	await dialogsClosed( page );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByText( "Create from JSON", { exact: true } ).click();
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill(
		JSON.stringify( {
			version: 1,
			name: "Spending types",
			rules: [
				{ option: "Food", keywords: [ "cafe" ], match: "contains" },
				{ option: "Travel", keywords: [], match: "contains" },
			],
		} )
	);
	// The panel is still opening, so a key press is safer than clicking a moving button.
	await page.getByRole( "button", { name: "Preview list", exact: true } ).press( "Enter" );
	await page.getByRole( "button", { name: "Create list", exact: true } ).click();
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();

	const table = page.getByRole( "region", { name: "Receipts", exact: true } );
	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const field = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await field.getByLabel( "Field name", { exact: true } ).fill( "Category" );
	await choose( page, field, "Field type", "Lookup" );
	await choose( page, field, "Saved list", "Spending types" );
	await field.getByLabel( "Enable Smart Lookup" ).check();
	await field.getByRole( "checkbox", { name: "merchant", exact: true } ).check();
	await field.getByRole( "button", { name: "Add field", exact: true } ).click();
	await dialogsClosed( page );
	return table;
}

function chart( page: Page ) {
	return page.locator( "[data-chart-id]" ).first();
}

test( "a chart leaves out records with no category, and a pre-filter finds them", async ( { page } ) => {
	test.setTimeout( 90_000 );
	await page.setViewportSize( { width: 1280, height: 900 } );
	const table = await addReceipts( page );

	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	let editor    = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	await choose( page, editor, "Dataset", "Receipts" );
	await choose( page, editor, "X axis", "Category" );
	await choose( page, editor, "Y axis", "Count records" );
	await expect( editor.locator( "[data-chart-key]" ) ).toHaveCount( 2 );
	await editor.getByRole( "button", { name: "Add filter", exact: true } ).click();
	await choose( page, editor, "Filter 1 field", "Category" );
	const options = editor.getByRole( "button", { name: "Filter 1 options", exact: true } );
	await expect( options ).toBeVisible();
	await choose( page, editor, "Filter 1 operator", "Is empty" );
	await expect( options ).toHaveCount( 0 );
	await expect( editor.locator( "[data-chart-key]" ) ).toHaveCount( 1 );
	await choose( page, editor, "Filter 1 operator", "Is any of" );
	await expect( options ).toBeVisible();
	await choose( page, editor, "Filter 1 operator", "Is not empty" );
	await expect( options ).toHaveCount( 0 );
	await expect( editor.locator( "[data-chart-key]" ) ).toHaveCount( 1 );
	await editor.getByRole( "button", { name: "Add to view", exact: true } ).click();
	await dialogsClosed( page );
	await expect( chart( page ).getByText( "2 records match" ) ).toBeVisible();

	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	editor = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await editor.getByRole( "button", { name: "Add pre-filter", exact: true } ).click();
	await editor.getByLabel( "Filter name", { exact: true } ).fill( "No category" );
	await choose( page, editor, "Condition 1 field", "Category" );
	await choose( page, editor, "Condition 1 operator", "Is empty" );
	await editor.getByRole( "button", { name: "Save pre-filter", exact: true } ).click();
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await dialogsClosed( page );
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
	await page.reload();

	await expect( chart( page ).getByText( "2 records match" ) ).toBeVisible();
	await table.getByRole( "button", { name: /^No category/ } ).click();
	await expect( table.locator( "tr[data-record-id]" ) ).toHaveCount( 1 );
	await expect( table.locator( "tr[data-record-id]" ) ).toContainText( "Unknown shop" );

	// Giving that record a category moves it from the pre-filter to the chart without a reload.
	await table.getByRole( "button", { name: /^Change Category for / } ).click();
	const picker = page.getByRole( "dialog", { name: "Choose Category", exact: true } );
	await picker.getByRole( "button", { name: "Travel", exact: true } ).click();
	await expect( table.locator( "tr[data-record-id]" ) ).toHaveCount( 0 );
	await expect( chart( page ).getByText( "3 records match" ) ).toBeVisible();

	await chart( page ).getByRole( "button", { name: "Edit chart", exact: true } ).click();
	editor = page.getByRole( "dialog", { name: "Edit chart", exact: true } );
	await expect( editor.getByRole( "button", { name: /^Filter 1 operator:/ } ) ).toHaveAccessibleName(
		"Filter 1 operator: Is not empty"
	);
} );
