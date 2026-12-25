import { test, expect, type Page, type Locator } from "@playwright/test";
import {
	createDefaultState,
	restoreState,
	STORAGE_KEY,
} from "../../src/app/prototypes/transaction-review/model";

async function choose( page: Page, dialog: Locator, label: string, option: string ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

async function chooseOptions( page: Page, dialog: Locator, index: number, options: string[] ) {
	await dialog.getByRole( "button", { name: `Condition ${ index } options`, exact: true } ).click();
	const menu = page.getByRole( "menu" );
	for ( const option of options ) {
		await menu.getByRole( "menuitemcheckbox", { name: option, exact: true } ).click();
	}
	await menu.getByRole( "menuitem", { name: "Done", exact: true } ).click();
}

async function openConfig( page: Page ) {
	await page.getByRole( "button", { name: "Edit table", exact: true } ).click();
	return page.getByRole( "dialog", { name: "Edit table", exact: true } );
}

async function startFilter( page: Page, label: string ) {
	const dialog = await openConfig( page );
	await dialog.getByRole( "button", { name: "Add pre-filter", exact: true } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( label );
	return dialog;
}

async function finishFilter( dialog: Locator ) {
	await dialog.getByRole( "button", { name: "Save pre-filter", exact: true } ).click();
	await expect( dialog.getByLabel( "Filter name", { exact: true } ) ).toHaveCount( 0 );
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
}

async function checkTab( page: Page, label: string, count: number ) {
	const tab = page.getByRole( "tab", { name: new RegExp( `^${ label }` ) } );
	await expect( tab.locator( "span" ) ).toHaveText( String( count ) );
	await tab.click();
	await expect( page.locator( "table tbody tr[data-transaction-id]" ) ).toHaveCount( count );
}

test( "configures named lookup, number and date pre-filters with per-view persistence", async ( { page } ) => {
	test.setTimeout( 90000 );
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	await expect( page.getByText( /^Suggested:/ ) ).toHaveCount( 0 );
	let dialog  = await startFilter( page, "Food or petrol" );
	await dialog.getByRole( "button", { name: "Save pre-filter", exact: true } ).click();
	await expect( dialog.getByRole( "alert" ) ).toContainText( "Choose a valid condition for Category" );
	await chooseOptions( page, dialog, 1, [ "Food", "Petrol" ] );
	await finishFilter( dialog );
	await checkTab( page, "Food or petrol", 4 );
	dialog      = await openConfig( page );
	await dialog.getByRole( "button", { name: "Edit Food or petrol filter", exact: true } ).click();
	await dialog.getByLabel( "Filter name", { exact: true } ).fill( "Large food or petrol" );
	await dialog.getByRole( "button", { name: "Add condition", exact: true } ).click();
	await choose( page, dialog, "Condition 2 field", "Amount" );
	await choose( page, dialog, "Condition 2 operator", ">=" );
	await dialog.getByRole( "spinbutton", { name: "Condition 2 value", exact: true } ).fill( "50" );
	await finishFilter( dialog );
	await checkTab( page, "Large food or petrol", 3 );
	dialog      = await startFilter( page, "Early October" );
	await choose( page, dialog, "Condition 1 field", "Date created" );
	await choose( page, dialog, "Condition 1 operator", "After" );
	await dialog.getByLabel( "Condition 1 value", { exact: true } ).fill( "2026-10-02" );
	await dialog.getByRole( "button", { name: "Add condition", exact: true } ).click();
	await choose( page, dialog, "Condition 2 field", "Date created" );
	await choose( page, dialog, "Condition 2 operator", "Before" );
	await dialog.getByLabel( "Condition 2 value", { exact: true } ).fill( "2026-10-05" );
	await finishFilter( dialog );
	await checkTab( page, "Early October", 4 );
	await page.reload();
	await checkTab( page, "Early October", 4 );
	dialog      = await openConfig( page );
	await dialog.getByRole( "checkbox", { name: "Show Early October filter", exact: true } ).uncheck();
	await dialog.getByRole( "checkbox", { name: "Show Suggested filter", exact: true } ).uncheck();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( page.getByRole( "tab", { name: /^All/ } ) ).toHaveAttribute( "aria-selected", "true" );
	await expect( page.getByRole( "tab", { name: /^Early October/ } ) ).toHaveCount( 0 );
	await expect( page.getByRole( "tab", { name: /^Suggested/ } ) ).toHaveCount( 0 );
	dialog      = await openConfig( page );
	await dialog.getByRole( "button", { name: "Edit Early October filter", exact: true } ).click();
	await expect( dialog.getByLabel( "Filter name", { exact: true } ) ).toBeFocused();
	await dialog.getByRole( "checkbox", { name: "Show Early October filter", exact: true } ).check();
	await dialog.getByRole( "checkbox", { name: "Show Early October filter", exact: true } ).uncheck();
	await dialog.getByRole( "button", { name: "Save pre-filter", exact: true } ).click();
	await expect(
		dialog.getByRole( "checkbox", { name: "Show Early October filter", exact: true } )
	).not.toBeChecked();
	await dialog.getByRole( "checkbox", { name: "Show Early October filter", exact: true } ).check();
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( page.getByRole( "tab", { name: /^All/ } ) ).toHaveAttribute( "aria-selected", "true" );
	await page.locator( "aside" ).getByRole( "button", { name: "Monthly spending", exact: true } ).click();
	await expect( page.getByRole( "tab", { name: /^Early October/ } ) ).toHaveCount( 0 );
	await expect( page.getByRole( "tab", { name: /^Suggested/ } ) ).toBeVisible();
	const saved = await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY );
	expect( restoreState( saved ).preFilters.daily ).toHaveLength( 5 );
	expect( restoreState( saved ).preFilters.monthly ).toHaveLength( 3 );
} );

test( "pre-filters support false booleans, custom lookups and numeric boundaries on desktop and mobile", async ( {
	page,
} ) => {
	test.setTimeout( 90000 );
	const state                                 = createDefaultState();
	state.fields                                = [
		{
			id: "field-project",
			label: "Project",
			type: "lookup",
			lookupId: "projects",
			options: [],
			optionsFromCategories: false,
		},
		{ id: "field-score", label: "Score", type: "number", options: [], optionsFromCategories: false },
		{
			id: "field-tags",
			label: "Tags",
			type: "multi-select",
			options: [ "Client", "Personal" ],
			optionsFromCategories: false,
		},
	];
	state.suggestionSettings[ "field-project" ] = {
		lookupId: "projects",
		enabled: true,
		sourceFieldIds: [ "merchant" ],
		rules: [
			{
				id: "rule-petronas",
				optionId: state.lookupOptions.projects[ 0 ].id,
				keywords: [ "petronas" ],
				match: "contains",
			},
		],
	};
	state.annotations[ "tx-001" ]               = {
		"field-project": "Atlas launch",
		"field-score": 0,
		"field-tags": [ "Client", "Personal" ],
		reimbursable: true,
	};
	state.annotations[ "tx-002" ]               = {
		"field-project": "Client onboarding",
		"field-score": 10,
		"field-tags": [ "Personal" ],
	};
	state.annotations[ "tx-003" ]               = { "field-score": 15, "field-tags": [ "Client" ] };
	await page.addInitScript(
		( { state, key } ) => {
			if ( localStorage.getItem( key ) === null ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ state, key: STORAGE_KEY }
	);
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	let dialog                                  = await startFilter( page, "Not reimbursable" );
	await choose( page, dialog, "Condition 1 field", "Reimbursable" );
	await choose( page, dialog, "Condition 1 value", "Is false" );
	await finishFilter( dialog );
	await checkTab( page, "Not reimbursable", 11 );
	dialog                                      = await startFilter( page, "Projects" );
	await choose( page, dialog, "Condition 1 field", "Project" );
	await chooseOptions( page, dialog, 1, [ "Atlas launch", "Client onboarding" ] );
	await finishFilter( dialog );
	await checkTab( page, "Projects", 3 );
	dialog                                      = await startFilter( page, "Client tags" );
	await choose( page, dialog, "Condition 1 field", "Tags" );
	await chooseOptions( page, dialog, 1, [ "Client" ] );
	await finishFilter( dialog );
	await checkTab( page, "Client tags", 2 );
	dialog                                      = await startFilter( page, "Zero score" );
	await choose( page, dialog, "Condition 1 field", "Score" );
	await dialog.getByRole( "button", { name: /^Condition 1 operator:/ } ).click();
	await expect(
		page.getByRole( "menu", { name: "Condition 1 operator", exact: true } ).getByRole( "menuitemradio" )
	).toHaveText( [ ">", "<", ">=", "<=", "=", "Is empty", "Is not empty" ] );
	await page.getByRole( "menuitemradio", { name: "=", exact: true } ).click();
	await dialog.getByRole( "button", { name: "Save pre-filter", exact: true } ).click();
	await expect( dialog.getByRole( "alert" ) ).toContainText( "Score" );
	await dialog.getByRole( "spinbutton", { name: "Condition 1 value", exact: true } ).fill( "0" );
	await finishFilter( dialog );
	await checkTab( page, "Zero score", 1 );
	for ( const width of [ 1280, 901, 900, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 900 } );
		dialog           = await openConfig( page );
		await dialog.getByRole( "button", { name: "Edit Not reimbursable filter", exact: true } ).click();
		const fieldsBox  = ( await dialog
			.getByRole( "region", { name: "Table fields", exact: true } )
			.boundingBox() )!;
		const filtersBox = ( await dialog
			.getByRole( "region", { name: "Pre-filters", exact: true } )
			.boundingBox() )!;
		if ( width > 900 ) {
			expect( filtersBox.x ).toBeGreaterThanOrEqual( fieldsBox.x + fieldsBox.width );
		} else {
			expect( filtersBox.y ).toBeGreaterThanOrEqual( fieldsBox.y + fieldsBox.height );
		}
		await expect( dialog.getByLabel( "Filter name", { exact: true } ) ).toBeInViewport( { ratio: 1 } );
		const nameBox    = ( await dialog.getByLabel( "Filter name", { exact: true } ).boundingBox() )!;
		const headerBox  = ( await dialog.locator( "header" ).boundingBox() )!;
		expect( nameBox.y ).toBeGreaterThanOrEqual( headerBox.y + headerBox.height );
		await expect( dialog.getByRole( "button", { name: /^Condition 1 value: Is false/ } ) ).toBeVisible();
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		if ( width === 1280 || width === 390 ) {
			await dialog.screenshot( { path: `test-results/screenshots/pre-filters-${ width }.png` } );
		}
		await dialog.getByRole( "button", { name: "Cancel pre-filter", exact: true } ).click();
		await dialog.getByRole( "button", { name: "Delete Zero score filter", exact: true } ).click();
		await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
		await expect( page.getByRole( "tab", { name: /^All/ } ) ).toHaveAttribute( "aria-selected", "true" );
		if ( width !== 320 ) {
			dialog = await startFilter( page, "Zero score" );
			await choose( page, dialog, "Condition 1 field", "Score" );
			await choose( page, dialog, "Condition 1 operator", "=" );
			await dialog.getByRole( "spinbutton", { name: "Condition 1 value", exact: true } ).fill( "0" );
			await finishFilter( dialog );
			await page.getByRole( "tab", { name: /^Zero score/ } ).click();
		}
	}
	await page.reload();
	await expect( page.getByRole( "tab", { name: /^Not reimbursable/ } ).locator( "span" ) ).toHaveText( "11" );
} );
