import { expect, test, type Page } from "@playwright/test";

const listJson = JSON.stringify( {
	version: 1,
	name: "Spend types",
	rules: [
		{ option: "Food", keywords: [ "cafe" ], match: "contains" },
		{ option: "Fuel", keywords: [ "shell" ], match: "contains" },
		{ option: "Other", keywords: [], match: "contains" },
	],
} );

async function importRecords( page: Page, extra: { code: string; merchant: string }[] = [] ) {
	await expect( page.getByRole( "button", { name: "Save view" } ) ).toBeEnabled();
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	const dialog = page.getByRole( "dialog" );
	await dialog
		.getByLabel( "Choose JSON or SQLite file" )
		.setInputFiles( {
			name: "spend.json",
			mimeType: "application/json",
			buffer: Buffer.from(
				JSON.stringify( [
					{ code: "A-001", merchant: "Corner Cafe" },
					{ code: "A-002", merchant: "Shell Station" },
					{ code: "A-003", merchant: "Book shop" },
					...extra,
				] )
			),
		} );
	await dialog.getByLabel( "Dataset name", { exact: true } ).fill( "spend" );
	await dialog.getByRole( "button", { name: "Import and add table" } ).click();
	return page.getByRole( "region", { name: "spend", exact: true } );
}

async function addSmartField(
	page: Page,
	table: ReturnType<Page["getByRole"]>,
	label: string,
	custom: boolean
) {
	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const editor = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await editor.getByLabel( "Field name", { exact: true } ).fill( label );
	await editor.getByRole( "button", { name: /^Field type/ } ).click();
	await editor.getByRole( "menuitemradio", { name: "Lookup", exact: true } ).click();
	await editor.getByRole( "button", { name: /^Saved list:/ } ).click();
	await editor.getByRole( "menuitemradio", { name: "Spend types", exact: true } ).click();
	await editor.getByLabel( "Enable Smart Lookup" ).check();
	await editor.getByRole( "checkbox", { name: "merchant", exact: true } ).check();
	const shared = editor.getByRole( "radio", { name: "Shared from Spend types", exact: true } );
	await expect( shared ).toBeChecked();
	await expect( editor.getByText( "Uses 2 keywords for 2 values from Spend types." ) ).toBeVisible();
	if ( custom ) {
		await editor.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
		await expect( editor.getByText( "Suggestion rules · 2", { exact: true } ) ).toBeVisible();
	}
	await editor.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( editor ).toBeHidden();
}

function suggestion( table: ReturnType<Page["getByRole"]>, field: string, code: string ) {
	return table.getByRole( "table" ).getByRole( "button", { name: new RegExp( `^Change ${ field } for ${ code }` ) } );
}

test( "a list created from JSON gives its keywords to shared fields and keeps them across reload", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	const table = await importRecords( page );

	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByText( "Create from JSON", { exact: true } ).click();
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill( listJson );
	await page.getByRole( "button", { name: "Preview list", exact: true } ).click();
	const preview = page.getByRole( "form", { name: "New list preview" } );
	await expect( preview.getByText( "3 values · 2 keywords · no duplicate keywords." ) ).toBeVisible();
	await expect( preview.getByLabel( "Lookup name" ) ).toHaveValue( "Spend types" );
	await preview.getByRole( "button", { name: "Create list", exact: true } ).click();
	await expect( page.getByText( "Created Spend types." ) ).toBeVisible();
	const card    = page.getByRole( "article" ).filter( { hasText: "Spend types" } );
	await expect( card.getByLabel( "Spend types values" ) ).toHaveText( "FoodFuelOther" );
	await expect( card.getByText( "2 Smart Lookup keywords", { exact: true } ) ).toBeVisible();

	await page.getByRole( "button", { name: "Overview", exact: true } ).click();
	await addSmartField( page, table, "Shared type", false );
	await addSmartField( page, table, "Own type", true );
	await expect( suggestion( table, "Shared type", "A-001" ) ).toContainText( "Food" );
	await expect( suggestion( table, "Own type", "A-001" ) ).toContainText( "Food" );
	await expect( suggestion( table, "Shared type", "A-003" ) ).not.toContainText( "Other" );

	// A keyword added to the list reaches the shared field only, once the list is saved.
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await card.getByRole( "button", { name: "Edit Spend types", exact: true } ).click();
	const editor  = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await expect( editor.getByText( "Suggestion rules · 2", { exact: true } ) ).toBeVisible();
	await editor
		.locator( "summary" )
		.filter( { hasText: /^Other/ } )
		.click();
	const keyword = editor.getByLabel( "Add keyword for Other" );
	await keyword.fill( "book" );
	await keyword.press( "Enter" );
	await expect( editor.getByText( "Suggestion rules · 3", { exact: true } ) ).toBeVisible();

	// Importing into the list adds a value it lacks to the values to add.
	await editor
		.getByLabel( "Paste / Import JSON" )
		.fill(
			JSON.stringify( {
				version: 1,
				rules: [ { option: "Travel", keywords: [ "grab" ], match: "contains" } ],
			} )
		);
	await editor.getByRole( "button", { name: "Preview import", exact: true } ).click();
	await expect( editor.getByText( /Adds 1 new value to the list: Travel\./ ) ).toBeVisible();
	await editor.getByRole( "button", { name: "Merge", exact: true } ).click();
	await expect( editor.getByText( "1 new value is added when you save the list." ) ).toBeVisible();
	await expect( editor.getByRole( "button", { name: "Remove Travel", exact: true } ) ).toBeVisible();
	await expect( card.getByText( "2 Smart Lookup keywords", { exact: true } ) ).toBeAttached();
	await editor.getByRole( "button", { name: "Save list", exact: true } ).click();
	await expect( editor ).toBeHidden();
	await expect( card.getByLabel( "Spend types values" ) ).toHaveText( "FoodFuelOtherTravel" );
	await expect( card.getByText( "4 Smart Lookup keywords", { exact: true } ) ).toBeVisible();

	// Cancel discards drafted keywords.
	await card.getByRole( "button", { name: "Edit Spend types", exact: true } ).click();
	await editor.locator( "summary" ).filter( { hasText: /^Food/ } ).click();
	const foodKeyword = editor.getByLabel( "Add keyword for Food" );
	await foodKeyword.fill( "bakery" );
	await foodKeyword.press( "Enter" );
	await expect( editor.getByText( "Suggestion rules · 5", { exact: true } ) ).toBeVisible();
	await editor.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await expect( editor ).toBeHidden();
	await expect( card.getByText( "4 Smart Lookup keywords", { exact: true } ) ).toBeVisible();

	await page.getByRole( "button", { name: "Overview", exact: true } ).click();
	await expect( suggestion( table, "Shared type", "A-003" ) ).toContainText( "Other" );
	await expect( suggestion( table, "Own type", "A-003" ) ).not.toContainText( "Other" );

	await page.getByRole( "button", { name: "Save view" } ).click();
	await page.reload();
	const restored = page.getByRole( "region", { name: "spend", exact: true } );
	await expect( suggestion( restored, "Shared type", "A-003" ) ).toContainText( "Other" );
	await expect( suggestion( restored, "Shared type", "A-002" ) ).toContainText( "Fuel" );
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect(
		page
			.getByRole( "article" )
			.filter( { hasText: "Spend types" } )
			.getByText( "4 Smart Lookup keywords", { exact: true } )
	).toBeVisible();
} );

const reviewKey = "general-data-dashboard.review.v1";

function storedField( page: Page, label: string ) {
	return page.evaluate(
		( [ key, name ] ) =>
			JSON.parse( localStorage.getItem( key )! ).fields.find(
				( item: { label: string } ) => item.label === name
			),
		[ reviewKey, label ]
	);
}

async function createList( page: Page, json: string, name: string ) {
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill( json );
	await page.getByRole( "button", { name: "Preview list", exact: true } ).click();
	await page
		.getByRole( "form", { name: "New list preview" } )
		.getByRole( "button", { name: "Create list" } )
		.click();
	await expect( page.getByText( `Created ${ name }.` ) ).toBeVisible();
}

test( "Smart Lookup drafts stay with their list, a plain field stays readable, and failures show once", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	const table    = await importRecords( page );
	const moodJson = JSON.stringify( {
		version: 1,
		name: "Moods",
		rules: [ { option: "Happy", keywords: [ "smile" ], match: "contains" } ],
	} );

	// A replacement file that is too large leaves nothing to create.
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByText( "Create from JSON", { exact: true } ).click();
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill( listJson );
	await page.getByRole( "button", { name: "Preview list", exact: true } ).click();
	await expect( page.getByRole( "button", { name: "Create list", exact: true } ) ).toBeVisible();
	const chooser = page.waitForEvent( "filechooser" );
	await page.getByRole( "button", { name: "Choose a lookup JSON file", exact: true } ).click();
	await (
		await chooser
	).setFiles( { name: "huge.json", mimeType: "application/json", buffer: Buffer.alloc( 2_000_001, " " ) } );
	await expect( page.getByText( "JSON must be 2,000,000 characters or fewer." ) ).toBeVisible();
	await expect( page.getByRole( "button", { name: "Create list", exact: true } ) ).toHaveCount( 0 );
	await createList( page, listJson, "Spend types" );
	await createList( page, moodJson, "Moods" );

	// A Lookup field that never turns Smart Lookup on saves no mode.
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();
	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	const add = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await add.getByLabel( "Field name", { exact: true } ).fill( "Plain" );
	await add.getByRole( "button", { name: /^Field type/ } ).click();
	await add.getByRole( "menuitemradio", { name: "Lookup", exact: true } ).click();
	await add.getByRole( "button", { name: /^Saved list:/ } ).click();
	await add.getByRole( "menuitemradio", { name: "Spend types", exact: true } ).click();
	await add.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( add ).toBeHidden();
	expect( Object.keys( ( await storedField( page, "Plain" ) ).settings ).sort() ).toEqual( [
		"enabled",
		"lookupId",
		"rules",
		"sourceFieldIds",
	] );

	// Custom keywords set aside on one list do not follow the field to another list.
	await table.getByRole( "button", { name: "Add field", exact: true } ).click();
	await add.getByLabel( "Field name", { exact: true } ).fill( "Mood" );
	await add.getByRole( "button", { name: /^Field type/ } ).click();
	await add.getByRole( "menuitemradio", { name: "Lookup", exact: true } ).click();
	await add.getByRole( "button", { name: /^Saved list:/ } ).click();
	await add.getByRole( "menuitemradio", { name: "Spend types", exact: true } ).click();
	await add.getByLabel( "Enable Smart Lookup" ).check();
	await add.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
	await add.getByRole( "radio", { name: "Shared from Spend types", exact: true } ).check();
	await add.getByRole( "button", { name: /^Saved list:/ } ).click();
	await add.getByRole( "menuitemradio", { name: "Moods", exact: true } ).click();
	await add.getByLabel( "Enable Smart Lookup" ).check();
	await add.getByRole( "checkbox", { name: "merchant", exact: true } ).check();
	await expect( add.getByRole( "radio", { name: "Shared from Moods", exact: true } ) ).toBeChecked();
	await add.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
	await expect( add.getByText( "Suggestion rules · 1", { exact: true } ) ).toBeVisible();
	await add.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( add ).toBeHidden();
	expect( ( await storedField( page, "Mood" ) ).settings.rulesFrom ).toBe( "field" );

	// An emptied Custom set stays empty, and Custom survives turning Smart Lookup off and on.
	await table.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const tableSettings = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await tableSettings.getByRole( "button", { name: "Edit Mood" } ).click();
	const edit          = page.getByRole( "dialog", { name: "Edit field", exact: true } );
	await edit.getByText( "Suggestion rules · 1", { exact: true } ).click();
	await edit
		.locator( "summary" )
		.filter( { hasText: /^Happy/ } )
		.click();
	await edit.getByRole( "button", { name: "Remove smile from Happy suggestions", exact: true } ).click();
	await expect( edit.getByText( "Suggestion rules · 0", { exact: true } ) ).toBeVisible();
	await edit.getByRole( "radio", { name: "Shared from Moods", exact: true } ).check();
	await edit.getByRole( "radio", { name: "Custom for this field", exact: true } ).check();
	await expect( edit.getByText( "Suggestion rules · 0", { exact: true } ) ).toBeVisible();
	await edit.getByLabel( "Enable Smart Lookup" ).uncheck();
	await edit.getByLabel( "Enable Smart Lookup" ).check();
	await expect( edit.getByRole( "radio", { name: "Custom for this field", exact: true } ) ).toBeChecked();
	await edit.getByRole( "button", { name: "Cancel", exact: true } ).click();
	await tableSettings.getByRole( "button", { name: "Done", exact: true } ).click();

	// A list save that fails is reported once, as an error, and the editor stays open.
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByRole( "button", { name: "Edit Spend types", exact: true } ).click();
	const listEditor = page.getByRole( "dialog", { name: "Edit list", exact: true } );
	await page.evaluate( ( key ) => localStorage.setItem( key, `${ localStorage.getItem( key ) } ` ), reviewKey );
	await listEditor
		.getByLabel( "Paste / Import JSON" )
		.fill(
			JSON.stringify( {
				version: 1,
				rules: [ { option: "Fuel", keywords: [ "petronas" ], match: "contains" } ],
			} )
		);
	await listEditor.getByRole( "button", { name: "Preview import", exact: true } ).click();
	await listEditor.getByRole( "button", { name: "Merge", exact: true } ).click();
	await listEditor.getByRole( "button", { name: "Save list", exact: true } ).click();
	const failure    = page.getByText( "Lookup changes could not be saved in this browser." );
	await expect( failure ).toHaveCount( 1 );
	await expect( listEditor.getByRole( "alert" ).filter( { hasText: "could not be saved" } ) ).toBeVisible();
} );

test( "a custom rule from Create and assign updates the displayed chart and leaves shared matches alone", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/" );
	const table       = await importRecords( page, [ { code: "A-004", merchant: "Book store" } ] );
	await page.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await page.getByText( "Create from JSON", { exact: true } ).click();
	await page.getByLabel( "Lookup JSON", { exact: true } ).fill( listJson );
	await page.getByRole( "button", { name: "Preview list", exact: true } ).click();
	await page
		.getByRole( "form", { name: "New list preview" } )
		.getByRole( "button", { name: "Create list", exact: true } )
		.click();
	await page.getByRole( "button", { name: "Overview", exact: true } ).click();
	await addSmartField( page, table, "Shared type", false );
	await addSmartField( page, table, "Own type", true );
	await page.getByRole( "button", { name: "Add chart", exact: true } ).click();
	const chartEditor = page.getByRole( "dialog", { name: "Add chart", exact: true } );
	for ( const [ label, name ] of [
		[ "Dataset", "spend" ],
		[ "X axis", "Own type" ],
		[ "Y axis", "Count records" ],
	] ) {
		await chartEditor.getByRole( "button", { name: new RegExp( "^" + label + ":" ) } ).click();
		await page
			.getByRole( "menu", { name: label, exact: true } )
			.getByRole( "menuitemradio", { name, exact: true } )
			.click();
	}
	await chartEditor.getByRole( "button", { name: "Add to view", exact: true } ).click();
	const chart       = page.locator( "[data-chart-id]" );
	await expect( chart.locator( "[data-chart-key]" ).first() ).toBeVisible();
	const books       = chart.locator( "[data-chart-key]" ).filter( { hasText: /^Books:/ } );
	await suggestion( table, "Own type", "A-003" ).click();
	const picker      = page.getByRole( "dialog", { name: "Choose Own type", exact: true } );
	await picker.getByText( "Advanced actions", { exact: true } ).click();
	await picker.getByRole( "checkbox", { name: "Save a rule from this record" } ).check();
	await picker.getByRole( "textbox" ).fill( "Books" );
	await picker.getByRole( "button", { name: "Create and assign" } ).click();
	const dialog      = page.getByRole( "dialog", { name: "Save rule", exact: true } );
	await expect( dialog ).toContainText( "this field's own keywords" );
	await expect( books ).toHaveAttribute( "data-chart-value", "1" );
	const input       = dialog.getByLabel( "Keyword", { exact: true } );
	await expect( input ).toBeFocused();
	await input.fill( "book" );
	await dialog.getByRole( "button", { name: "Save rule", exact: true } ).click();
	await expect( books ).toHaveAttribute( "data-chart-value", "2" );
	await expect( suggestion( table, "Own type", "A-004" ) ).toContainText( "Books" );
	await expect( suggestion( table, "Shared type", "A-004" ) ).not.toContainText( "Books" );
	await expect( page.getByText( /Books will be suggested/ ) ).toBeVisible();
} );
