import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function openViewPicker( page: Page ) {
	const navigation = page.getByRole( "navigation", { name: "Saved views" } );
	await navigation.getByRole( "button", { name: /More/ } ).click();
	return page.getByRole( "dialog", { name: "Choose a view" } );
}

async function selectView( picker: Locator, name: string ) {
	await picker.getByRole( "button", { name: new RegExp( `^${ name }\\s` ) } ).click();
	await expect( picker ).toHaveCount( 0 );
}

test( "transaction view picker searches, pins, reorders, selects, and restores focus", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/prototypes/transaction-review" );
	const navigation  = page.getByRole( "navigation", { name: "Saved views" } );
	const active      = navigation.getByRole( "button", { name: /^Daily review/ } );
	await expect( active ).toBeVisible();
	const more        = navigation.getByRole( "button", { name: /More/ } );
	const sidebar     = page.getByRole( "complementary", { name: "Workspace sidebar" } );
	const pinnedViews = sidebar.getByRole( "group", { name: "Pinned views" } );
	await expect( pinnedViews.getByRole( "button" ) ).toHaveText( [ "Daily review", "Monthly spending" ] );
	await expect( pinnedViews.getByRole( "button", { name: "Daily review", exact: true } ) ).toHaveAttribute(
		"aria-current",
		"page"
	);
	await expect( sidebar.locator( '[aria-current="page"]' ) ).toHaveCount( 1 );
	let picker        = await openViewPicker( page );
	const search      = picker.getByLabel( "Search views" );
	await search.fill( "Monthly" );
	await expect( picker.getByRole( "button", { name: /^Monthly spending\s/ } ) ).toBeVisible();
	await expect( picker.getByRole( "button", { name: /^Monthly spending\s/ } ) ).toContainText(
		"12 records · 1 table"
	);
	await expect( picker.getByRole( "button", { name: /^Daily review\s/ } ) ).toHaveCount( 0 );
	await search.fill( "" );

	await picker.getByRole( "button", { name: "Arrange pins" } ).click();
	await expect( picker.getByRole( "button", { name: "Move Daily review earlier" } ) ).toBeDisabled();
	await expect( picker.getByRole( "button", { name: "Move Monthly spending later" } ) ).toBeDisabled();
	await picker.getByRole( "button", { name: "Move Monthly spending earlier" } ).click();
	await expect( picker.getByRole( "button", { name: "Move Monthly spending earlier" } ) ).toBeDisabled();
	await expect( picker.getByRole( "button", { name: "Move Daily review later" } ) ).toBeDisabled();
	await expect( pinnedViews.getByRole( "button" ) ).toHaveText( [ "Monthly spending", "Daily review" ] );

	await picker.getByRole( "button", { name: "Unpin Monthly spending" } ).click();
	await expect( picker.getByRole( "button", { name: "Pin Monthly spending" } ) ).toBeVisible();
	await expect( pinnedViews.getByRole( "button" ) ).toHaveText( [ "Daily review" ] );
	await picker.getByRole( "button", { name: "Pin Monthly spending" } ).click();
	await expect( picker.getByRole( "button", { name: "Unpin Monthly spending" } ) ).toBeVisible();
	await expect( pinnedViews.getByRole( "button" ) ).toHaveText( [ "Daily review", "Monthly spending" ] );

	await page.keyboard.press( "Escape" );
	await expect( picker ).toHaveCount( 0 );
	await expect( more ).toBeFocused();
	picker = await openViewPicker( page );
	await selectView( picker, "Monthly spending" );
	await expect(
		page.getByRole( "table", { name: "Monthly spending transactions", exact: true } )
	).toBeVisible();
	await expect( navigation.getByRole( "button", { name: /^Monthly spending/ } ) ).toBeVisible();
	await expect( navigation.getByRole( "button", { name: /^Monthly spending/ } ) ).toContainText(
		"12 records · 1 table"
	);
	await expect( pinnedViews.getByRole( "button", { name: "Monthly spending", exact: true } ) ).toHaveAttribute(
		"aria-current",
		"page"
	);
	await pinnedViews.getByRole( "button", { name: "Daily review", exact: true } ).click();
	await expect( page.getByRole( "table", { name: "Daily review transactions", exact: true } ) ).toBeVisible();
	await sidebar.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await expect( pinnedViews.locator( '[aria-current="page"]' ) ).toHaveCount( 0 );
	await pinnedViews.getByRole( "button", { name: "Monthly spending", exact: true } ).click();
	await expect(
		page.getByRole( "table", { name: "Monthly spending transactions", exact: true } )
	).toBeVisible();
	picker = await openViewPicker( page );
	await picker.getByRole( "button", { name: "Unpin Daily review", exact: true } ).click();
	await picker.getByRole( "button", { name: "Unpin Monthly spending", exact: true } ).click();
	await expect( pinnedViews.getByRole( "button" ) ).toHaveCount( 0 );
	await expect( pinnedViews ).toContainText( "Pin views in the view picker to add shortcuts here." );
	await page.keyboard.press( "Escape" );
	await expect( picker ).toHaveCount( 0 );
	await sidebar.getByRole( "button", { name: "Lookups", exact: true } ).click();
	await sidebar.getByRole( "button", { name: "Transactions", exact: true } ).click();
	await expect(
		page.getByRole( "table", { name: "Monthly spending transactions", exact: true } )
	).toBeVisible();
	await expect( sidebar.getByRole( "button", { name: "Transactions", exact: true } ) ).toHaveAttribute(
		"aria-current",
		"page"
	);
} );

test( "mobile view picker sheet selects views and restores modal focus without overflow", async ( { page } ) => {
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await page.goto( "/prototypes/transaction-review" );

	for ( const width of [ 390, 320 ] ) {
		await page.setViewportSize( { width, height: 844 } );
		const navigation = page.getByRole( "navigation", { name: "Saved views" } );
		const more       = navigation.getByRole( "button", { name: /More/ } );
		let picker       = await openViewPicker( page );
		await expect( picker ).toBeVisible();
		await expect.poll( async () => page.evaluate( () => document.body.style.overflow ) ).toBe( "hidden" );
		const bounds     = await picker.boundingBox();
		expect( bounds ).not.toBeNull();
		expect( bounds!.x ).toBeGreaterThanOrEqual( 0 );
		expect( bounds!.x + bounds!.width ).toBeLessThanOrEqual( width );
		expect( bounds!.y ).toBeGreaterThanOrEqual( 0 );
		expect( bounds!.y + bounds!.height ).toBeLessThanOrEqual( 844 );
		await page.keyboard.press( "Escape" );
		await expect( picker ).toHaveCount( 0 );
		await expect( more ).toBeFocused();
		await expect.poll( async () => page.evaluate( () => document.body.style.overflow ) ).toBe( "" );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );

		picker           = await openViewPicker( page );
		if ( width === 320 ) {
			await picker.getByRole( "button", { name: "Unpin Monthly spending", exact: true } ).click();
		}
		await selectView( picker, "Monthly spending" );
		await expect( navigation.getByRole( "button", { name: /^Monthly spending/ } ) ).toBeVisible();
		await expect( page.getByRole( "heading", { name: "October 2026 spending" } ) ).toBeVisible();
		await expect.poll( async () => page.evaluate( () => document.body.style.overflow ) ).toBe( "" );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		const menuButton = page.getByRole( "button", { name: "Menu", exact: true } );
		await menuButton.click();
		const drawer     = page.getByRole( "dialog", { name: "Workspace menu" } );
		const drawerPins = drawer.getByRole( "group", { name: "Pinned views" } );
		await expect( drawerPins.getByRole( "button" ) ).toHaveText(
			width === 320 ? [ "Daily review" ] : [ "Daily review", "Monthly spending" ]
		);
		await drawerPins.getByRole( "button", { name: "Daily review", exact: true } ).click();
		await expect( drawer ).toHaveCount( 0 );
		await expect( menuButton ).toBeFocused();
		await expect( navigation.getByRole( "button", { name: /^Daily review/ } ) ).toBeVisible();
	}
} );

test( "daily review still switches its original saved views through the shared picker", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/prototypes/daily-review" );
	const navigation   = page.getByRole( "navigation", { name: "Saved views" } );
	await expect( navigation.getByRole( "button", { name: /^All field notes/ } ) ).toBeVisible();
	const picker       = await openViewPicker( page );
	await selectView( picker, "Needs review" );
	await expect( navigation.getByRole( "button", { name: /^Needs review/ } ) ).toBeVisible();
	const reviewRegion = page.getByRole( "region", { name: "Field notes, scroll to see more records" } );
	const reviewTable  = reviewRegion.getByRole( "table" );
	await expect( reviewTable ).toBeVisible();
	await expect( reviewTable.getByRole( "rowheader" ) ).toHaveCount( 3 );
} );
