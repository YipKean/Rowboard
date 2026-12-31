import { expect, test, type Page } from "@playwright/test";
import { resetServerData, serverOrigin, signInAs } from "../support/serverViews";
import { addFromMenu } from "../support/addMenu";

async function openImport( page: Page ) {
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await addFromMenu( page, "Table" );
	return page.getByRole( "dialog" );
}

function openImportedTable( page: Page, name: string ) {
	return page.getByRole( "region", { name, exact: true } );
}

async function editList( page: Page, name: string, changes: { name?: string; add?: string } ) {
	await page.getByRole( "button", { name: `Edit ${ name }`, exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	if ( changes.name ) {
		await dialog.getByLabel( "List name" ).fill( changes.name );
	}
	if ( changes.add ) {
		await dialog.getByLabel( /Add values/ ).fill( changes.add );
	}
	await dialog.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( dialog ).toBeHidden();
}

async function importRuleFixture( page: Page, custom = false ) {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	const dialog = await openImport( page );
	await dialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( {
		name: "save-rule-fixture.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( [
				{ code: "A-001", merchant: "TEALIVE SS2 #4411" },
				{ code: "A-002", merchant: "TEALIVE SS2 #227" },
				{ code: "A-003", merchant: "Corner Cafe" },
				{ code: "A-004", merchant: "Cafe Avenue" },
			] )
		),
	} );
	await dialog.getByLabel( "Dataset name", { exact: true } ).fill( "save rule fixture" );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	const table  = openImportedTable( page, "save rule fixture" );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByText( "Create from JSON", { exact: true } ).click();
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill(
		JSON.stringify( {
			version: 1,
			name: "Drink types",
			rules: [
				{ option: "Tea", keywords: [], match: "contains" },
				{ option: "Coffee", keywords: [ "tealive" ], match: "contains" },
			],
		} )
	);
	await page.getByRole( "button", { name: "Preview list", exact: true } ).click();
	await page
		.getByRole( "form", { name: "New list preview" } )
		.getByRole( "button", { name: "Create list", exact: true } )
		.click();
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();

	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const field = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await field.getByLabel( "Field name", { exact: true } ).fill( "Drink" );
	await field.getByRole( "button", { name: /^Field type/ } ).click();
	await field.getByRole( "menuitemradio", { name: "Lookup", exact: true } ).click();
	await field.getByRole( "button", { name: /^Saved list:/ } ).click();
	await field.getByRole( "menuitemradio", { name: "Drink types", exact: true } ).click();
	await field.getByLabel( "Enable Smart Lookup" ).check();
	await field.getByRole( "checkbox", { name: "merchant", exact: true } ).check();
	if ( custom ) {
		await field.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
	}
	await field.getByRole( "button", { name: "Add field", exact: true } ).click();
	return table;
}

function lookupButton( table: ReturnType<Page["getByRole"]>, code: string ) {
	return table.getByRole( "table" ).getByRole( "button", { name: new RegExp( `^Change Drink for ${ code }` ) } );
}

test( "imported lookups retain manual choices and suggestion overrides across reload", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	const importDialog = await openImport( page );
	await importDialog.getByLabel( "Choose JSON or SQLite file" ).setInputFiles( {
		name: "lookup-fixture.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify( [
				{ code: "A-001", merchant: "The Cafe" },
				{ code: "A-002", merchant: "Corner Cafe" },
				{ code: "A-003", merchant: "Cafe Market" },
				{ code: "A-004", merchant: "Cafe Avenue" },
			] )
		),
	} );
	await importDialog.getByLabel( "Dataset name", { exact: true } ).fill( "lookup fixture" );
	await importDialog.getByRole( "button", { name: "Import and add table" } ).click();
	const table        = openImportedTable( page, "lookup fixture" );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByLabel( "Lookup name" ).fill( "Travel categories" );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	await editList( page, "Travel categories", { add: "Food\nTravel" } );
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();

	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const addField = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await addField.getByLabel( "Field name", { exact: true } ).fill( "Category" );
	await addField.getByRole( "button", { name: /^Field type/ } ).click();
	await addField.getByRole( "menuitemradio", { name: "Lookup", exact: true } ).click();
	await expect(
		addField.getByRole( "button", { name: "Choice source: Saved list", exact: true } )
	).toBeVisible();
	await addField.getByRole( "button", { name: /^Saved list:/ } ).click();
	await addField.getByRole( "menuitemradio", { name: "Travel categories", exact: true } ).click();
	await addField.getByRole( "button", { name: "Add field", exact: true } ).click();

	const first = table.getByRole( "button", { name: "Category for A-001", exact: true } );
	await first.click();
	await page.getByRole( "menuitemradio", { name: "Food", exact: true } ).click();
	await expect( first ).toContainText( "Food" );
	await first.click();
	await page.getByRole( "menuitemradio", { name: "Clear selection", exact: true } ).click();
	await expect( first ).toContainText( "Choose" );
	await first.click();
	await expect( page.getByRole( "menuitemradio", { name: "Travel", exact: true } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await editList( page, "Travel categories", { name: "Travel labels" } );
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();

	const editTable       = table.getByRole( "button", { name: "Edit table", exact: true } );
	await editTable.click();
	const tableSettings   = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await tableSettings.getByRole( "button", { name: "Edit Category" } ).click();
	const fieldEditor     = page.getByRole( "dialog", { name: "Edit field", exact: true } );
	await fieldEditor.getByLabel( "Enable Smart Lookup" ).check();
	await fieldEditor.getByRole( "checkbox", { name: "merchant", exact: true } ).check();
	await fieldEditor.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
	await fieldEditor.locator( "summary" ).filter( { hasText: "Suggestion rules" } ).click();
	await fieldEditor.locator( "summary" ).filter( { hasText: /^Food/ } ).click();
	const keyword         = fieldEditor.getByLabel( "Add keyword for Food" );
	await keyword.fill( "cafe" );
	await keyword.press( "Enter" );
	await fieldEditor.getByRole( "button", { name: "Save field", exact: true } ).click();
	await tableSettings.getByRole( "button", { name: "Edit Category" } ).click();
	const disabledEditor  = page.getByRole( "dialog", { name: "Edit field", exact: true } );
	await disabledEditor.getByLabel( "Enable Smart Lookup" ).uncheck();
	await disabledEditor.getByRole( "button", { name: "Save field", exact: true } ).click();
	await tableSettings.getByRole( "button", { name: "Edit Category" } ).click();
	const reenabledEditor = page.getByRole( "dialog", { name: "Edit field", exact: true } );
	await expect(
		reenabledEditor.getByRole( "button", { name: "Field type: Lookup", exact: true } )
	).toBeVisible();
	await expect( reenabledEditor.getByLabel( "Enable Smart Lookup" ) ).not.toBeChecked();
	await reenabledEditor.getByLabel( "Enable Smart Lookup" ).check();
	await reenabledEditor.locator( "summary" ).filter( { hasText: "Suggestion rules" } ).click();
	await reenabledEditor.locator( "summary" ).filter( { hasText: /^Food/ } ).click();
	await expect(
		reenabledEditor.getByRole( "button", { name: "Remove cafe from Food suggestions", exact: true } )
	).toBeVisible();
	await reenabledEditor.getByRole( "button", { name: "Save field", exact: true } ).click();
	await tableSettings.getByRole( "button", { name: "Done", exact: true } ).click();
	const desktopTable    = table.getByRole( "table" );
	await expect( desktopTable.getByText( "Needs review", { exact: true } ) ).toHaveCount( 3 );

	await table.getByRole( "button", { name: /^Change Category for A-003/ } ).click();
	const picker = page.getByRole( "dialog", { name: "Choose Category", exact: true } );
	await picker.getByRole( "button", { name: "Travel", exact: true } ).click();
	await expect( table.getByRole( "button", { name: /^Change Category for A-003/ } ) ).toContainText( "Travel" );

	await table.getByRole( "button", { name: /^Change Category for A-002/ } ).click();
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "button", { name: "Dismiss Category suggestion for A-002" } ).click();
	await expect( desktopTable.getByText( "Suggestion dismissed", { exact: true } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( picker ).toBeHidden();

	await page.getByRole( "button", { name: "Save view" } ).click();
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Saved this view in this browser." } )
	).toBeVisible();
	await page.reload();
	const restoredTable        = openImportedTable( page, "lookup fixture" );
	const restoredDesktopTable = restoredTable.getByRole( "table" );
	await expect( restoredTable.getByRole( "button", { name: /^Change Category for A-003/ } ) ).toContainText(
		"Travel"
	);
	const overriddenRow        = restoredTable.getByRole( "row" ).filter( { hasText: "A-003" } );
	await expect( overriddenRow.getByText( "Manual", { exact: true } ) ).toBeVisible();
	await expect( restoredDesktopTable.getByText( "Suggestion dismissed", { exact: true } ) ).toBeVisible();

	await page.setViewportSize( { width: 390, height: 740 } );
	const fourthCard   = restoredTable.getByRole( "listitem" ).filter( { hasText: "A-004" } );
	await fourthCard.getByRole( "button", { name: /^Show editable review fields for / } ).click();
	const fourthChoice = fourthCard.getByRole( "button", { name: /^Change Category for A-004/ } );
	await fourthChoice.click();
	const search       = picker.getByLabel( "Search category" );
	await expect( search ).toBeFocused();
	await expect( picker ).toHaveCSS( "transform", "none" );
	const bounds       = await picker.boundingBox();
	expect( bounds ).not.toBeNull();
	expect( bounds!.x ).toBeGreaterThanOrEqual( 0 );
	expect( bounds!.x + bounds!.width ).toBeLessThanOrEqual( 390 );
	expect( bounds!.y ).toBeGreaterThanOrEqual( 0 );
	expect( bounds!.y + bounds!.height ).toBeLessThanOrEqual( 740 );
	await page.keyboard.press( "Escape" );
	await expect( fourthChoice ).toBeFocused();
} );

test( "removing a list value warns, then clears it from records, and a used list cannot be deleted", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	const importDialog = await openImport( page );
	await importDialog
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "tag-fixture.json",
			mimeType: "application/json",
			buffer: Buffer.from( JSON.stringify( [ { code: "T-001" }, { code: "T-002" } ] ) ),
		} );
	await importDialog.getByLabel( "Dataset name", { exact: true } ).fill( "tag fixture" );
	await importDialog.getByRole( "button", { name: "Import and add table" } ).click();
	const table        = openImportedTable( page, "tag fixture" );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByLabel( "Lookup name" ).fill( "Tags" );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	// Add to list moves typed values into the list as pending chips, and refuses a repeat.
	await page.getByRole( "button", { name: "Edit Tags", exact: true } ).click();
	const draft     = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	const addToList = draft.getByRole( "button", { name: "Add to list", exact: true } );
	await expect( addToList ).toBeDisabled();
	await draft.getByLabel( /Add values/ ).fill( "Food\nTravel" );
	await addToList.click();
	await expect( draft.getByLabel( /Add values/ ) ).toHaveValue( "" );
	await expect( draft.getByText( "2 new values are added when you save the list." ) ).toBeVisible();
	await draft.getByLabel( /Add values/ ).fill( "food" );
	await addToList.click();
	await expect( draft.getByRole( "alert" ) ).toHaveText( "food is already on the list." );
	await draft.getByLabel( /Add values/ ).fill( "" );
	await draft.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( draft ).toBeHidden();
	await expect( page.getByLabel( "Tags values" ) ).toHaveText( "FoodTravel" );
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();

	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const addField = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await addField.getByLabel( "Field name", { exact: true } ).fill( "Tag" );
	await addField.getByRole( "button", { name: /^Field type/ } ).click();
	await addField.getByRole( "menuitemradio", { name: "Lookup", exact: true } ).click();
	await addField.getByRole( "button", { name: /^Saved list:/ } ).click();
	await addField.getByRole( "menuitemradio", { name: "Tags", exact: true } ).click();
	await addField.getByRole( "button", { name: "Add field", exact: true } ).click();
	const first    = table.getByRole( "button", { name: "Tag for T-001", exact: true } );
	await first.click();
	await page.getByRole( "menuitemradio", { name: "Food", exact: true } ).click();
	await expect( first ).toContainText( "Food" );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByRole( "button", { name: "Delete Tags", exact: true } ).click();
	const deleteDialog = page.getByRole( "dialog", { name: "Delete list", exact: true } );
	await expect( deleteDialog ).toContainText( "Tags is used by Tag." );
	await expect( deleteDialog.getByRole( "button", { name: "Delete list", exact: true } ) ).toHaveCount( 0 );
	await deleteDialog.getByRole( "button", { name: "Close", exact: true } ).click();

	await page.getByRole( "button", { name: "Edit Tags", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await dialog.getByRole( "button", { name: "Remove Food", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( dialog.getByRole( "alert" ) ).toHaveText(
		"Food is set on 1 record. Saving clears it from those records. This can't be undone."
	);
	await expect( dialog.getByRole( "button", { name: "Back", exact: true } ) ).toBeFocused();
	await dialog.getByRole( "button", { name: "Remove and save", exact: true } ).click();
	await expect( dialog ).toBeHidden();
	const list   = page.getByRole( "article" ).filter( { hasText: "Tags" } );
	await expect( list.getByText( "Food", { exact: true } ) ).toHaveCount( 0 );

	await page.getByRole( "button", { name: "Overview", exact: true } ).click();
	await expect( first ).toContainText( "Choose" );
	await first.click();
	await expect( page.getByRole( "menuitemradio", { name: "Food", exact: true } ) ).toHaveCount( 0 );
	await expect( page.getByRole( "menuitemradio", { name: "Travel", exact: true } ) ).toBeVisible();
} );

test( "saving an open list editor preserves a rename in another tab", async ( { context, page } ) => {
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByLabel( "Lookup name" ).fill( "Original" );
	await page.getByRole( "button", { name: "Create lookup", exact: true } ).click();
	await page.getByRole( "button", { name: "Edit Original", exact: true } ).click();
	const draft = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await draft.getByLabel( /Add values/ ).fill( "Fuel" );
	const other = await context.newPage();
	await other.goto( "/" );
	await other.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await editList( other, "Original", { name: "Renamed" } );
	await expect( page.locator( "article" ).filter( { hasText: "Renamed" } ) ).toBeAttached();
	await draft.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( draft.getByRole( "alert" ) ).toContainText( "This list changed" );
	await draft.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await editList( page, "Renamed", { add: "Fuel" } );
	await expect( page.getByLabel( "Renamed values" ) ).toContainText( "Fuel" );
} );

test( "a picked value can save a shared Smart Lookup rule, move a keyword, and undo only the rule", async ( {
	page,
} ) => {
	const table = await importRuleFixture( page );

	await lookupButton( table, "A-001" ).click();
	const picker = page.getByRole( "dialog", { name: "Choose Drink", exact: true } );
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "checkbox", { name: "Save a rule from this record", exact: true } ).check();
	await picker.getByRole( "button", { name: "Tea", exact: true } ).click();

	const saveRule = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	await expect( saveRule.getByLabel( "Keyword", { exact: true } ) ).toHaveValue( "A-001" );
	await saveRule.getByRole( "radio", { name: "merchant", exact: true } ).check();
	await expect( saveRule.getByLabel( "Keyword", { exact: true } ) ).toHaveValue( "TEALIVE SS2 #4411" );
	await saveRule.getByLabel( "Keyword", { exact: true } ).fill( "tealive" );
	await expect( saveRule.getByRole( "status" ) ).toContainText( "currently suggests Coffee" );
	await expect( saveRule.getByText( /shared keywords of Drink types/ ) ).toBeVisible();

	for ( const width of [ 390, 320 ] ) {
		await page.setViewportSize( { width, height: 740 } );
		await expect( saveRule.getByRole( "button", { name: "Move keyword and save rule" } ) ).toBeInViewport( {
			ratio: 1,
		} );
		await expect
			.poll( () =>
				saveRule.evaluate( ( element ) =>
					[ element, ...element.querySelectorAll( "div, footer" ) ].every(
						( item ) => item.scrollWidth <= item.clientWidth + 1
					)
				)
			)
			.toBe( true );
		await expect( saveRule.getByRole( "status" ) ).toBeInViewport( { ratio: 1 } );
		const bounds = await saveRule.boundingBox();
		expect( bounds ).not.toBeNull();
		expect( bounds!.x ).toBeGreaterThanOrEqual( 0 );
		expect( bounds!.x + bounds!.width ).toBeLessThanOrEqual( width );
	}
	await page.setViewportSize( { width: 1280, height: 850 } );
	await saveRule.getByRole( "button", { name: "Move keyword and save rule", exact: true } ).click();
	await expect( saveRule ).toBeHidden();
	await expect( lookupButton( table, "A-002" ) ).toContainText( "Tea" );
	await expect(
		table.getByRole( "row" ).filter( { hasText: "A-002" } ).getByText( "Needs review", { exact: true } )
	).toBeVisible();

	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await page.reload();
	const restored = openImportedTable( page, "save rule fixture" );
	await expect( lookupButton( restored, "A-002" ) ).toContainText( "Tea" );

	// A second saved rule is undone; the earlier manual pick remains on its record.
	await lookupButton( restored, "A-003" ).click();
	await page
		.getByRole( "dialog", { name: "Choose Drink", exact: true } )
		.getByText( "Advanced actions", { exact: true } )
		.click();
	const secondPicker = page.getByRole( "dialog", { name: "Choose Drink", exact: true } );
	await secondPicker.getByRole( "checkbox", { name: "Save a rule from this record", exact: true } ).check();
	await secondPicker.getByRole( "button", { name: "Coffee", exact: true } ).click();
	const secondRule   = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	await secondRule.getByLabel( "Keyword", { exact: true } ).fill( "cafe" );
	await secondRule.getByRole( "button", { name: "Save rule", exact: true } ).click();
	await expect( lookupButton( restored, "A-004" ) ).toContainText( "Coffee" );
	await restored.getByRole( "button", { name: /^Undo/ } ).click();
	await expect( lookupButton( restored, "A-003" ) ).toContainText( "Coffee" );
	await expect( lookupButton( restored, "A-004" ) ).not.toContainText( "Coffee" );
} );

test( "confirmed and manual values can create a rule directly without changing their status", async ( {
	page,
} ) => {
	const table   = await importRuleFixture( page );
	const picker  = page.getByRole( "dialog", { name: "Choose Drink", exact: true } );
	const rule    = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	const keyword = rule.getByLabel( "Keyword", { exact: true } );

	const confirmed    = lookupButton( table, "A-001" );
	await confirmed.click();
	await picker.getByRole( "button", { name: "Confirm suggestion", exact: true } ).click();
	const confirmedRow = table.getByRole( "row" ).filter( { hasText: "A-001" } );
	await expect( confirmedRow.getByText( "Confirmed", { exact: true } ) ).toBeVisible();

	await confirmed.click();
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await expect( picker.getByRole( "checkbox", { name: "Save a rule from this record" } ) ).toHaveCount( 0 );
	await picker.getByRole( "button", { name: "Create rule from this record" } ).press( "Enter" );
	await expect( keyword ).toBeFocused();
	await expect( keyword ).toHaveValue( "A-001" );
	await expect( rule.getByText( "Coffee", { exact: true } ) ).toBeVisible();
	await rule.getByRole( "radio", { name: "merchant", exact: true } ).check();
	await expect( keyword ).toHaveValue( "TEALIVE SS2 #4411" );
	await page.keyboard.press( "Escape" );
	await expect( confirmed ).toBeFocused();
	await expect( confirmedRow.getByText( "Confirmed", { exact: true } ) ).toBeVisible();

	await lookupButton( table, "A-003" ).click();
	await picker.getByRole( "button", { name: "Tea", exact: true } ).click();
	await expect( picker ).toBeHidden();
	await page.setViewportSize( { width: 390, height: 850 } );
	const card      = table.getByRole( "listitem" ).filter( { hasText: "A-003" } );
	const manual    = card.getByRole( "button", { name: /^Change Drink for A-003/ } );
	await expect( manual.locator( ".." ).getByText( "Manual", { exact: true } ) ).toBeVisible();
	await manual.click();
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "button", { name: "Create rule from this record" } ).click();
	await expect( keyword ).toHaveValue( "A-003" );
	await expect( rule.getByText( "Tea", { exact: true } ) ).toBeVisible();
	await keyword.fill( "cafe" );
	await rule.getByRole( "button", { name: "Save rule", exact: true } ).click();
	await expect( rule ).toBeHidden();
	await expect( manual ).toHaveText( "Tea" );
	await expect( manual.locator( ".." ).getByText( "Manual", { exact: true } ) ).toBeVisible();
	const suggested = table.getByRole( "listitem" ).filter( { hasText: "A-004" } );
	const next      = suggested.getByRole( "button", { name: /^Change Drink for A-004/ } );
	await expect( next ).toHaveText( "Tea" );
	await expect( next.locator( ".." ).getByText( "Needs review", { exact: true } ) ).toBeVisible();
} );

test( "Not now keeps the picked value without adding a rule", async ( { page } ) => {
	const table  = await importRuleFixture( page );
	await lookupButton( table, "A-003" ).click();
	const picker = page.getByRole( "dialog", { name: "Choose Drink", exact: true } );
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "checkbox", { name: "Save a rule from this record", exact: true } ).check();
	await picker.getByRole( "button", { name: "Coffee", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	const input  = dialog.getByLabel( "Keyword", { exact: true } );
	const save   = dialog.getByRole( "button", { name: "Save rule", exact: true } );
	for ( const keyword of [ "", "***", "x".repeat( 101 ) ] ) {
		await input.fill( keyword );
		await expect( dialog.getByRole( "alert" ) ).toBeVisible();
		await expect( save ).toBeDisabled();
	}
	await input.fill( "TEALIVE!" );
	await expect( dialog.getByRole( "status" ) ).toContainText( "already suggests" );
	await expect( save ).toBeDisabled();
	await input.fill( "cafe" );
	await expect( save ).toBeEnabled();
	await dialog.getByRole( "button", { name: "Not now", exact: true } ).click();
	await expect( lookupButton( table, "A-003" ) ).toBeFocused();
	await expect( dialog ).toBeHidden();
	await expect( lookupButton( table, "A-003" ) ).toContainText( "Coffee" );
	await expect( lookupButton( table, "A-004" ) ).not.toContainText( "Coffee" );
} );

test( "a Custom field saves its rule to the field instead of the shared list", async ( { page } ) => {
	const table  = await importRuleFixture( page, true );
	await lookupButton( table, "A-003" ).click();
	const picker = page.getByRole( "dialog", { name: "Choose Drink", exact: true } );
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "checkbox", { name: "Save a rule from this record", exact: true } ).check();
	await picker.getByRole( "textbox" ).fill( "Boba" );
	await picker.getByRole( "button", { name: "Create and assign", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	await expect( dialog.getByText( "Saves to this field's own keywords.", { exact: true } ) ).toBeVisible();
	await dialog.getByLabel( "Keyword", { exact: true } ).fill( "cafe" );
	await dialog.getByRole( "button", { name: "Save rule", exact: true } ).click();
	await expect( lookupButton( table, "A-004" ) ).toContainText( "Boba" );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	const list = page.getByRole( "article" ).filter( { hasText: "Drink types" } );
	await expect( list.getByText( "1 Smart Lookup keyword", { exact: true } ) ).toBeVisible();
} );

test( "an open rule preview refuses a list changed in another tab", async ( { page, context } ) => {
	const table  = await importRuleFixture( page );
	await lookupButton( table, "A-003" ).click();
	const picker = page.getByRole( "dialog", { name: "Choose Drink", exact: true } );
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "checkbox", { name: "Save a rule from this record" } ).check();
	await picker.getByRole( "button", { name: "Coffee", exact: true } ).click();
	const dialog = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	await dialog.getByLabel( "Keyword", { exact: true } ).fill( "cafe" );
	const other  = await context.newPage();
	await other.goto( "/" );
	await other.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await editList( other, "Drink types", { add: "Water" } );
	await expect( dialog.getByRole( "alert" ) ).toContainText( "list changed" );
	await expect( dialog.getByRole( "button", { name: "Save rule", exact: true } ) ).toBeDisabled();
	await dialog.getByRole( "button", { name: "Not now" } ).click();
	await expect( lookupButton( table, "A-003" ) ).toContainText( "Coffee" );
	await expect( lookupButton( table, "A-004" ) ).not.toContainText( "Coffee" );
} );

test( "an editor saves a scoped rule and a viewer gets its suggestions without rule access", async ( {
	browser,
} ) => {
	await resetServerData();
	const owner  = await browser.newContext( { baseURL: serverOrigin } );
	const editor = await browser.newContext( { baseURL: serverOrigin } );
	const viewer = await browser.newContext( { baseURL: serverOrigin } );
	try {
		// Only an owner can make an imported dataset available on other devices.
		await signInAs( owner.request, "owner" );
		const seed     = await owner.newPage();
		const imported = seed.waitForResponse(
			( response ) => response.url().includes( "/api/datasets/" ) && response.request().method() === "PUT"
		);
		await importRuleFixture( seed );
		expect( ( await imported ).ok() ).toBe( true );
		await seed.getByRole( "button", { name: "Save view", exact: true } ).click();
		await expect( seed.getByRole( "status" ).filter( { hasText: "Saved. Other devices" } ) ).toBeVisible();

		await signInAs( editor.request, "editor" );
		const page   = await editor.newPage();
		await page.goto( "/" );
		const table  = openImportedTable( page, "save rule fixture" );
		await lookupButton( table, "A-003" ).click();
		const picker = page.getByRole( "dialog", { name: "Choose Drink" } );
		await picker.getByText( "Advanced actions", { exact: true } ).click();
		await picker.getByRole( "checkbox", { name: "Save a rule from this record" } ).check();
		await picker.getByRole( "button", { name: "Coffee", exact: true } ).click();
		const dialog = page.getByRole( "dialog", { name: "Save rule" } );
		await dialog.getByLabel( "Keyword", { exact: true } ).fill( "cafe" );
		const upload = page.waitForResponse(
			( response ) =>
				response.url().endsWith( "/api/review" ) &&
				response.request().method() === "PUT" &&
				!!response.request().postData()?.includes( '"cafe"' )
		);
		await dialog.getByRole( "button", { name: "Save rule", exact: true } ).click();
		const saved  = await upload;
		expect( saved.ok() ).toBe( true );
		expect( saved.request().headers()[ "x-workspace-scope" ] ).toBeTruthy();

		await signInAs( viewer.request, "viewer" );
		const other    = await viewer.newPage();
		await other.goto( "/" );
		const match    = lookupButton( openImportedTable( other, "save rule fixture" ), "A-004" );
		await expect( match ).toContainText( "Coffee" );
		await match.click();
		const readOnly = other.getByRole( "dialog", { name: "Choose Drink" } );
		await readOnly.getByText( "Advanced actions", { exact: true } ).click();
		await expect( readOnly.getByRole( "checkbox", { name: "Save a rule from this record" } ) ).toBeDisabled();
		await expect( readOnly ).toContainText( "You need editing access" );
	} finally {
		await owner.close();
		await editor.close();
		await viewer.close();
	}
} );
