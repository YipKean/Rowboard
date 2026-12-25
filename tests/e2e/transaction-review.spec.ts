import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
	createDefaultState,
	MAX_ADDED_TRANSACTIONS,
	restoreState,
	STORAGE_KEY,
	fieldOptions,
} from "../../src/app/prototypes/transaction-review/model";
import { tableItems } from "../../src/app/prototypes/transaction-review/tableLayouts";

test( "table layouts support paired rows, full widths, independent controls and saved views", async ( {
	page,
} ) => {
	test.setTimeout( 60_000 );
	await page.setViewportSize( { width: 1440, height: 1000 } );
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	const panels      = page.locator( "[data-table-id]" );
	const first       = panels.nth( 0 );
	const second      = panels.nth( 1 );
	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect( panels ).toHaveCount( 2 );
	const chooseWidth = async ( panel: Locator, width: string ) => {
		await panel.getByRole( "button", { name: "Edit table", exact: true } ).click();
		const dialog = page.getByRole( "dialog", { name: "Edit table", exact: true } );
		await chooseDialogOption( page, dialog, "Table width", width );
		await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	};
	await expect( page.getByRole( "button", { name: /^Table columns:/ } ) ).toHaveCount( 0 );
	// Both boxes come from one frame. Separate reads could straddle a layout
	// transition, such as the app grid animating after a resize past 900px.
	const geometry    = async () => {
		const [ left, right ] = await panels.evaluateAll( ( elements ) =>
			elements.slice( 0, 2 ).map( ( element ) => {
				const { x, y, width, height } = element.getBoundingClientRect();
				return { x, y, width, height };
			} )
		);
		if ( !left || !right ) {
			throw new Error( "Missing table geometry" );
		}
		return { left, right };
	};
	await chooseWidth( first, "Half width" );
	let boxes         = await geometry();
	expect( Math.abs( boxes.left.y - boxes.right.y ) ).toBeLessThan( 2 );
	expect( boxes.right.x ).toBeGreaterThan( boxes.left.x + boxes.left.width );
	await first
		.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } )
		.first()
		.fill( "Shared across tables" );
	await expect( second.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ).first() ).toHaveValue(
		"Shared across tables"
	);
	await first.getByRole( "tab", { name: /^Needs review/ } ).click();
	await expect( second.getByRole( "tab", { name: /^All/ } ) ).toHaveAttribute( "aria-selected", "true" );
	await first.getByRole( "tab", { name: /^All/ } ).click();

	await second.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const editor = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await editor.getByLabel( "Table title", { exact: true } ).fill( "Comparison" );
	await editor.getByRole( "checkbox", { name: "Notes", exact: true } ).uncheck();
	await chooseDialogOption( page, editor, "Table width", "Full width" );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( second.getByRole( "heading", { name: "Comparison", exact: true } ) ).toBeVisible();
	await expect( second.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ) ).toHaveCount( 0 );
	await expect( first.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ).first() ).toHaveValue(
		"Shared across tables"
	);
	boxes        = await geometry();
	expect( boxes.right.y ).toBeGreaterThan( boxes.left.y + boxes.left.height );
	expect( boxes.right.width ).toBeGreaterThan( boxes.left.width * 1.9 );

	await selectTransactionView( page, "Monthly spending" );
	await expect( panels ).toHaveCount( 1 );
	await expect( panels.first() ).toHaveAttribute( "data-span", "full" );
	await selectTransactionView( page, "Daily review" );
	const savedTables = await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY );
	expect( restoreState( savedTables ).viewLayouts.daily.items ).toHaveLength( 2 );
	await page.reload();
	await expect( panels ).toHaveCount( 2 );
	await expect( second.getByRole( "heading", { name: "Comparison", exact: true } ) ).toBeVisible();
	await expect( first ).toHaveAttribute( "data-span", "half" );
	await second.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await expect( editor.getByRole( "checkbox", { name: "Notes", exact: true } ) ).not.toBeChecked();
	await chooseDialogOption( page, editor, "Table width", "Half width" );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await chooseWidth( first, "Full width" );
	await chooseWidth( second, "Full width" );
	boxes             = await geometry();
	expect( boxes.right.y ).toBeGreaterThan( boxes.left.y + boxes.left.height );
	expect( Math.abs( boxes.right.width - boxes.left.width ) ).toBeLessThan( 2 );
	await chooseWidth( first, "Half width" );
	await chooseWidth( second, "Half width" );
	for ( const width of [ 1280, 901, 900, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 1000 } );
		await page.waitForFunction( () => document.getAnimations().length === 0 );
		boxes = await geometry();
		if ( width > 900 ) {
			expect( Math.abs( boxes.left.y - boxes.right.y ) ).toBeLessThan( 2 );
		} else {
			expect( boxes.right.y ).toBeGreaterThan( boxes.left.y + boxes.left.height );
		}
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		if ( width === 1280 || width === 390 ) {
			await page.screenshot( { path: `test-results/screenshots/table-layout-${ width }.png` } );
		}
	}
	await page.setViewportSize( { width: 1440, height: 1000 } );
	await second.getByRole( "button", { name: "Edit table", exact: true } ).click();
	page.once( "dialog", ( dialog ) => dialog.accept() );
	await editor.getByRole( "button", { name: "Remove table", exact: true } ).click();
	await expect( panels ).toHaveCount( 1 );
	await expect( page.getByRole( "button", { name: "Add table", exact: true } ) ).toBeFocused();
	await expect( first.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ).first() ).toHaveValue(
		"Shared across tables"
	);
	await page.reload();
	await expect( panels ).toHaveCount( 1 );
} );

async function openFieldSettings( page: Page, label: string ) {
	await page.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await page
		.getByRole( "dialog", { name: "Edit table", exact: true } )
		.getByRole( "button", { name: `Edit ${ label }`, exact: true } )
		.click();
	return page.getByRole( "dialog", { name: "Edit field", exact: true } );
}

test( "category modal creates beside search and uses the shared advanced disclosure", async ( { page } ) => {
	test.setTimeout( 60_000 );
	await page.goto( "/prototypes/transaction-review" );
	await page
		.locator( '[data-table-id="daily"]' )
		.getByRole( "button", { name: /Change category for Shell Jalan Ampang/ } )
		.first()
		.click();
	const dialog   = page.getByRole( "dialog", { name: "Choose category", exact: true } );
	const search   = dialog.getByLabel( "Search categories", { exact: true } );
	const create   = dialog.getByRole( "button", { name: "Create category", exact: true } );
	const advanced = dialog.locator( "details" );
	const trigger  = advanced.locator( ":scope > summary" );
	const panel    = advanced.getByRole( "region", { includeHidden: true } );
	await expect( search ).toBeFocused();
	await expect( create ).toBeDisabled();
	await expect( dialog.getByLabel( "New category name" ) ).toHaveCount( 0 );
	await search.fill( "Food" );
	await expect( create ).toBeDisabled();
	await search.fill( "  Health  " );
	await expect( create ).toBeEnabled();
	for ( const width of [ 1280, 901, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 1000 } );
		await page.mouse.move( 0, 0 );
		await create.hover();
		await expect( create ).toHaveCSS( "width", "172px" );
		const inputBox  = await search.boundingBox();
		const buttonBox = await create.boundingBox();
		if ( !inputBox || !buttonBox ) {
			throw new Error( "Missing category search geometry" );
		}
		expect( Math.abs( buttonBox.x - inputBox.x - inputBox.width - 12 ) ).toBeLessThan( 1 );
		expect( Math.abs( buttonBox.y + buttonBox.height / 2 - inputBox.y - inputBox.height / 2 ) ).toBeLessThan(
			1
		);
		await expect( dialog.locator( "[data-modal-body]" ) ).toHaveCSS(
			"padding-left",
			width <= 700 ? "16px" : "18px"
		);
		await expect( advanced ).toHaveJSProperty( "open", false );
		await expect( panel ).toHaveAttribute( "aria-hidden", "true" );
		await expect( dialog.getByRole( "checkbox", { name: /Save an exact merchant rule/ } ) ).toHaveCount( 0 );
		await trigger.focus();
		await page.keyboard.press( "Enter" );
		await expect( advanced ).toHaveAttribute( "data-open", "true" );
		await expect( panel ).toHaveAttribute( "aria-hidden", "false" );
		await expect( panel ).toHaveCSS( "opacity", "1" );
		await expect( trigger ).toHaveCSS( "min-height", "56px" );
		await expect( dialog.getByRole( "checkbox", { name: /Save an exact merchant rule/ } ) ).toBeVisible();
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		if ( width === 1280 || width === 390 ) {
			await expect( create ).toHaveCSS( "width", "44px" );
			await expect( create.locator( "span" ) ).toHaveCSS( "opacity", "0" );
			await dialog.screenshot( { path: `test-results/screenshots/category-modal-${ width }.png` } );
		}
		await trigger.focus();
		await page.keyboard.press( "Enter" );
		await expect( advanced ).toHaveAttribute( "data-open", "false" );
	}
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await expect( trigger.locator( "svg" ) ).toHaveCSS( "transition-duration", "0s" );
	await create.focus();
	await expect( create ).toHaveCSS( "transition-duration", "0s" );
	await page.keyboard.press( "Enter" );
	await expect( dialog ).toHaveCount( 0 );
	const saved    = await page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ), STORAGE_KEY );
	expect( saved.categories ).toContain( "Health" );
	expect( saved.manualOverrides[ "tx-001" ] ).toBe( "Health" );
} );

test( "table header actions use reload-style icon expansion and a static edit pen", async ( { page } ) => {
	await page.goto( "/prototypes/transaction-review" );
	const table = page.locator( '[data-table-id="daily"]' );
	const add   = table.getByRole( "button", { name: "Add field", exact: true } );
	const undo  = table.getByRole( "button", { name: "Undo last data edit", exact: true } );
	const edit  = table.getByRole( "button", { name: "Edit table", exact: true } );
	await expect( undo ).toBeDisabled();
	await expect( edit ).toHaveText( "" );
	await expect( edit.locator( "svg" ) ).toHaveCount( 1 );
	for ( const width of [ 1280, 901, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 1000 } );
		await page.mouse.move( 0, 0 );
		await expect( add ).toHaveCSS( "width", "44px" );
		await expect( edit ).toHaveCSS( "width", "44px" );
		await add.hover();
		await expect( add ).toHaveCSS( "width", "132px" );
		await expect( add ).toHaveCSS( "color", "rgb(255, 255, 255)" );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
	}
	await add.click();
	await expect( page.getByRole( "dialog", { name: "Add field", exact: true } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( add ).toBeFocused();
	await page.setViewportSize( { width: 1280, height: 1000 } );
	const note  = table.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ).first();
	await note.fill( "Undo this change" );
	await expect( undo ).toBeEnabled();
	for ( const width of [ 390, 320 ] ) {
		await page.setViewportSize( { width, height: 1000 } );
		await add.focus();
		const toolbarTop = await table
			.locator( '[class*="toolbar"]' )
			.evaluate( ( element ) => element.getBoundingClientRect().top + window.scrollY );
		await undo.hover();
		await expect( undo ).toHaveAttribute( "data-expanded", "true" );
		await expect( add ).toHaveCSS( "width", "44px" );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		const updatedTop = await table
			.locator( '[class*="toolbar"]' )
			.evaluate( ( element ) => element.getBoundingClientRect().top + window.scrollY );
		expect( Math.abs( updatedTop - toolbarTop ) ).toBeLessThan( 1 );
	}
	await page.setViewportSize( { width: 1280, height: 1000 } );
	await page.mouse.move( 0, 0 );
	await undo.focus();
	await expect( undo ).toHaveCSS( "width", "208px" );
	await page.keyboard.press( "Enter" );
	await expect( note ).toHaveValue( "" );
	await expect( undo ).toBeDisabled();
	await expect( undo ).toHaveCSS( "width", "44px" );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await add.focus();
	await expect( add ).toHaveCSS( "transition-duration", "0s" );
	await expect( add ).toHaveCSS( "width", "132px" );
} );

async function saveFieldSettings( page: Page ) {
	await page
		.getByRole( "dialog", { name: "Edit field", exact: true } )
		.getByRole( "button", { name: "Save field", exact: true } )
		.click();
	await page
		.getByRole( "dialog", { name: "Edit table", exact: true } )
		.getByRole( "button", { name: "Done", exact: true } )
		.click();
}

async function chooseFieldValue( page: Page, field: Locator, value: string ) {
	await field.click();
	await page.getByRole( "menu" ).getByRole( "menuitemradio", { name: value, exact: true } ).click();
}

async function navigateWorkspace( page: Page, destination: "Transactions" | "Lookups" ) {
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	const sidebar           = page.locator( "aside" );
	const destinationButton = sidebar.getByRole( "button", { name: destination, exact: true } );
	const menuButton        = page.getByRole( "button", { name: "Menu", exact: true } );
	await expect
		.poll( async () => ( await destinationButton.isVisible() ) || ( await menuButton.isVisible() ) )
		.toBe( true );
	if ( await destinationButton.isVisible() ) {
		await destinationButton.click();
		return;
	}

	await menuButton.click();
	const drawer = page.getByRole( "dialog", { name: "Workspace menu" } );
	await drawer.getByRole( "button", { name: destination, exact: true } ).click();
	await expect( drawer ).toHaveCount( 0 );
}

async function selectTransactionView( page: Page, view: "Daily review" | "Monthly spending" ) {
	await navigateWorkspace( page, "Transactions" );
	const table = page.getByRole( "table", { name: `${ view } transactions`, exact: true } );
	if ( await table.isVisible() ) {
		return;
	}

	const navigation = page.getByRole( "navigation", { name: "Saved views" } );
	await navigation.getByRole( "button", { name: /More/ } ).click();
	const picker     = page.getByRole( "dialog", { name: "Choose a view" } );
	await picker.getByRole( "button", { name: new RegExp( `^${ view }\\s` ) } ).click();
	await expect( picker ).toHaveCount( 0 );
	if ( await table.isVisible() ) {
		await expect( table ).toBeVisible();
	} else {
		await expect( navigation.getByRole( "button", { name: new RegExp( `^${ view }` ) } ) ).toBeVisible();
	}
}

async function chooseDialogOption( page: Page, dialog: Locator, label: string, option: string | RegExp ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	const menu = page.getByRole( "menu", { name: label } );
	await menu.getByRole( "menuitemradio", { name: option, exact: true } ).click();
}

test( "starter categories and tags are available in Transaction review", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 900 } );
	await page.goto( "/prototypes/transaction-review" );
	await navigateWorkspace( page, "Lookups" );
	const tagsCard = page
		.getByRole( "article" )
		.filter( { has: page.getByRole( "heading", { name: "Transaction tags", exact: true } ) } );
	await expect( tagsCard ).toContainText( "Bundled demo list" );
	await expect( tagsCard ).toContainText( "Recurring" );
	await selectTransactionView( page, "Daily review" );
	const row      = page.locator( 'table tr[data-transaction-id="tx-001"]' );
	const category = row.getByRole( "button", { name: /Change category for Shell Jalan Ampang/ } );
	await category.click();
	await page.getByRole( "button", { name: "Tolls", exact: true } ).click();
	await expect( category ).toHaveAccessibleName( /current category Tolls/ );
	await page.getByRole( "button", { name: "Add field", exact: true } ).click();
	const dialog   = page.getByRole( "dialog", { name: "Add field" } );
	await dialog.getByLabel( "Field name" ).fill( "Tags" );
	await chooseDialogOption( page, dialog, "Field type", "Multi select" );
	await chooseDialogOption( page, dialog, "Choice source", "Transaction tags · 8 values" );
	await dialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	await row.getByRole( "button", { name: "Tags for Shell Jalan Ampang" } ).click();
	await page.getByRole( "menuitemcheckbox", { name: "Work", exact: true } ).click();
	await page.getByRole( "menuitemcheckbox", { name: "Recurring", exact: true } ).click();
	await page.getByRole( "menuitem", { name: "Done", exact: true } ).click();
	await page.setViewportSize( { width: 390, height: 900 } );
	await page.reload();
	await expect( page.getByRole( "button", { name: "Tags for Shell Jalan Ampang" } ).first() ).toHaveText(
		"Work, Recurring"
	);
} );

test( "choice menus support single and multiple selection, keyboard, persistence, and mobile", async ( {
	page,
} ) => {
	const state      = createDefaultState();
	state.fields     = [
		{
			id: "field-tags",
			label: "Tags",
			type: "multi-select",
			options: [ "Client", "Personal", "Other" ],
			optionsFromCategories: false,
		},
		{
			id: "field-trip",
			label: "Trip",
			type: "single-select",
			options: [],
			optionsFromCategories: false,
			lookupId: "projects",
		},
	];
	state.visibility.daily.push( "field-tags", "field-trip" );
	await page.addInitScript(
		( { state, key } ) => {
			if ( !localStorage.getItem( key ) ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ state, key: STORAGE_KEY }
	);
	await page.goto( "/prototypes/transaction-review" );
	const row        = page.locator( 'table tr[data-transaction-id="tx-001"]' );
	const tags       = row.getByLabel( "Tags for Shell Jalan Ampang" );
	await tags.press( "ArrowDown" );
	const menu       = page.getByRole( "menu" );
	const client     = menu.getByRole( "menuitemcheckbox", { name: "Client", exact: true } );
	await expect( client ).toBeFocused();
	await page.keyboard.press( "Space" );
	await expect( client ).toBeChecked();
	await menu.getByRole( "menuitemcheckbox", { name: "Personal", exact: true } ).click();
	await expect( menu ).toBeVisible();
	await expect( tags ).toHaveText( "Client, Personal" );
	await expect( tags ).toHaveAccessibleDescription( "Client, Personal" );
	await page.screenshot( { path: "test-results/screenshots/transaction-choice-desktop.png" } );
	await page.keyboard.press( "Escape" );
	await expect( tags ).toBeFocused();
	const trip       = row.getByLabel( "Trip for Shell Jalan Ampang" );
	await chooseFieldValue( page, trip, "Atlas launch" );
	await expect( trip ).toHaveText( "Atlas launch" );
	await expect( trip ).toBeFocused();
	await expect( menu ).toHaveCount( 0 );
	await chooseFieldValue( page, trip, "Clear selection" );
	await expect( trip ).toHaveText( "Choose trip…" );
	await page.reload();
	await expect( tags ).toHaveText( "Client, Personal" );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	for ( const width of [ 390, 320 ] ) {
		await page.setViewportSize( { width, height: 844 } );
		const mobileTags = page
			.locator( "article" )
			.filter( { has: page.getByText( "2026-10-02", { exact: true } ) } )
			.getByLabel( "Tags for Shell Jalan Ampang" );
		await mobileTags.click();
		const bounds     = await menu.boundingBox();
		expect( bounds ).not.toBeNull();
		expect( bounds!.x ).toBeGreaterThanOrEqual( 0 );
		expect( bounds!.x + bounds!.width ).toBeLessThanOrEqual( width );
		expect( bounds!.y + bounds!.height ).toBeLessThanOrEqual( 844 );
		expect( await menu.evaluate( ( element ) => getComputedStyle( element ).animationName ) ).toBe( "none" );
		if ( width === 390 ) {
			await page.screenshot( { path: "test-results/screenshots/transaction-choice-mobile.png" } );
		}
		await menu.getByRole( "menuitem", { name: "Done", exact: true } ).click();
		await expect( mobileTags ).toBeFocused();
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
	}
	const mobileTags = page
		.locator( "article" )
		.filter( { has: page.getByText( "2026-10-02", { exact: true } ) } )
		.getByLabel( "Tags for Shell Jalan Ampang" );
	await mobileTags.click();
	await menu.getByRole( "menuitem", { name: "Clear selection", exact: true } ).click();
	await expect( mobileTags ).toHaveText( "Choose tags…" );
} );

test( "workspace fills the viewport and keeps reduced-motion navigation accessible", async ( { page } ) => {
	await page.setViewportSize( { width: 1440, height: 900 } );
	await page.goto( "/prototypes/transaction-review" );
	const savedViews  = page.getByRole( "navigation", { name: "Saved views" } );
	await expect( savedViews.getByRole( "button", { name: /^Daily review/ } ) ).toBeVisible();
	const layout      = await page.locator( "main" ).evaluate( ( element ) => {
		const bounds = element.getBoundingClientRect();
		return {
			x: bounds.x,
			y: bounds.y,
			width: bounds.width,
			pageWidth: document.documentElement.clientWidth,
			height: bounds.height,
		};
	} );
	expect( layout.x ).toBe( 0 );
	expect( layout.y ).toBe( 0 );
	expect( layout.width ).toBe( layout.pageWidth );
	expect( layout.height ).toBeGreaterThanOrEqual( 900 );
	await expect( page.locator( "aside nav button svg" ) ).toHaveCount( 4 );
	await expect( page.locator( 'table input[placeholder="Add a note…"]' ).first() ).toHaveAccessibleName(
		"Notes for Shell Jalan Ampang"
	);
	await page.setViewportSize( { width: 320, height: 740 } );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	const menu        = page.getByRole( "button", { name: "Menu", exact: true } );
	await menu.click();
	const drawer      = page.getByRole( "dialog", { name: "Workspace menu" } );
	await expect( drawer ).toBeVisible();
	const drawerStyle = await drawer.evaluate( ( element ) => ( {
		height: element.getBoundingClientRect().height,
		entrance: getComputedStyle( element ).getPropertyValue( "--modal-enter-transform" ).trim(),
		transition: getComputedStyle( element ).transitionDuration,
		overflow: document.documentElement.scrollWidth > window.innerWidth,
	} ) );
	expect( drawerStyle ).toEqual( { height: 740, entrance: "none", transition: "0.1s", overflow: false } );
	await expect( drawer.getByRole( "button", { name: "Transactions", exact: true } ) ).toBeFocused();
	await page.keyboard.press( "Escape" );
	await expect( menu ).toBeFocused();
} );

test( "Add field dropdowns stay inside the mobile dialog and close before the dialog", async ( { page } ) => {
	await page.setViewportSize( { width: 390, height: 844 } );
	await page.goto( "/prototypes/transaction-review" );
	await navigateWorkspace( page, "Lookups" );
	const longLookup = "W".repeat( 40 );
	await page.getByLabel( "Lookup name" ).fill( longLookup );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	await navigateWorkspace( page, "Transactions" );
	await selectTransactionView( page, "Daily review" );

	const opener     = page.getByRole( "button", { name: "Add field" } );
	await opener.click();
	const dialog     = page.getByRole( "dialog", { name: "Add field" } );
	const fieldType  = dialog.getByRole( "button", { name: /^Field type:/ } );
	await fieldType.press( "ArrowDown" );
	let menu         = page.getByRole( "menu", { name: "Field type" } );
	await expect( menu ).toBeVisible();
	expect(
		await menu.evaluate( ( element ) => {
			const modal = element.closest( "dialog" );
			return modal instanceof HTMLDialogElement && modal.open;
		} )
	).toBe( true );
	// The menu opened while the sheet was still sliding in, so measure where both come to rest.
	await dialog.evaluate( ( element ) =>
		Promise.all( element.getAnimations().map( ( animation ) => animation.finished ) ).then( () => undefined )
	);
	const typeBounds = await menu.boundingBox();
	expect( typeBounds ).not.toBeNull();
	expect( typeBounds!.x ).toBeGreaterThanOrEqual( 0 );
	expect( typeBounds!.x + typeBounds!.width ).toBeLessThanOrEqual( 390 );
	expect( typeBounds!.y ).toBeGreaterThanOrEqual( 0 );
	expect( typeBounds!.y + typeBounds!.height ).toBeLessThanOrEqual( 844 );
	await page.keyboard.press( "Escape" );
	await expect( menu ).toHaveCount( 0 );
	await expect( dialog ).toBeVisible();
	await expect( fieldType ).toBeFocused();
	await chooseDialogOption( page, dialog, "Field type", "Lookup" );

	const lookupList   = dialog.getByRole( "button", { name: /^Lookup list:/ } );
	await lookupList.press( "ArrowDown" );
	menu               = page.getByRole( "menu", { name: "Lookup list" } );
	await expect( menu ).toBeVisible();
	const lookupBounds = await menu.boundingBox();
	expect( lookupBounds ).not.toBeNull();
	expect( lookupBounds!.x ).toBeGreaterThanOrEqual( 0 );
	expect( lookupBounds!.x + lookupBounds!.width ).toBeLessThanOrEqual( 390 );
	expect( lookupBounds!.y ).toBeGreaterThanOrEqual( 0 );
	expect( lookupBounds!.y + lookupBounds!.height ).toBeLessThanOrEqual( 844 );
	await menu.getByRole( "menuitemradio", { name: `${ longLookup } · 0 values`, exact: true } ).click();
	await expect( dialog ).toBeVisible();
	await lookupList.press( "ArrowDown" );
	menu               = page.getByRole( "menu", { name: "Lookup list" } );
	await expect( menu ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( menu ).toHaveCount( 0 );
	await expect( dialog ).toBeVisible();
	await expect( lookupList ).toBeFocused();
	await page.keyboard.press( "Escape" );
	await expect( dialog ).toHaveCount( 0 );
	await expect( opener ).toBeFocused();
} );

test( "transaction review keeps category choices, fields, views, and local edits coherent", async ( {
	page,
} ) => {
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "heading", { name: "Review transactions" } ) ).toBeVisible();
	await expect( page.locator( 'table[aria-label="Daily review transactions"] tbody tr' ) ).toHaveCount( 12 );
	await expect( page.getByRole( "region", { name: "Bulk actions", includeHidden: true } ) ).toHaveCount( 0 );
	await expect(
		page.getByRole( "checkbox", { name: /^Select .*transactions?\b/, includeHidden: true } )
	).toHaveCount( 0 );
	await expect( page.locator( '[data-transaction-id="tx-007"]' ) ).toContainText( "Needs review" );

	const firstBrew      = page.locator(
		'table[aria-label="Daily review transactions"] tr[data-transaction-id="tx-007"]'
	);
	await firstBrew.getByRole( "button", { name: /Change category for Brew & Crumb, PJ/ } ).click();
	const categoryDialog = page.getByRole( "dialog", { name: "Choose category" } );
	await expect( categoryDialog.getByLabel( "Search categories" ) ).toBeFocused();
	await categoryDialog.getByText( "Advanced actions", { exact: true } ).click();
	await categoryDialog.getByLabel( "Save an exact merchant rule for Brew & Crumb, PJ" ).check();
	await categoryDialog.getByRole( "button", { name: "Entertainment", exact: true } ).click();
	const ruleDialog     = page.getByRole( "dialog", { name: "Confirm merchant rule" } );
	await expect( ruleDialog ).toContainText( "Brew & Crumb, PJ" );
	await expect( ruleDialog ).toContainText( "Entertainment" );
	await ruleDialog.getByRole( "button", { name: "Save exact merchant rule" } ).click();
	const secondBrew     = page.locator(
		'table[aria-label="Daily review transactions"] tr[data-transaction-id="tx-008"]'
	);
	await expect( secondBrew ).toContainText( "Entertainment" );
	await expect( secondBrew ).toContainText( "Auto" );

	const grab     = page.locator(
		'table[aria-label="Daily review transactions"] tr[data-transaction-id="tx-009"]'
	);
	await grab.getByRole( "button", { name: /Change category for Grab Malaysia/ } ).click();
	await page.getByRole( "button", { name: "Petrol", exact: true } ).click();
	await expect( grab ).toContainText( "Manual" );
	const bookshop = page.locator(
		'table[aria-label="Daily review transactions"] tr[data-transaction-id="tx-010"]'
	);
	await bookshop.getByRole( "button", { name: /Change category for Kedai Buku Ilham/ } ).click();
	await page.getByLabel( "Search categories" ).fill( "  Health  " );
	await page.getByRole( "button", { name: "Create category", exact: true } ).click();
	await expect( bookshop ).toContainText( "Health" );
	await expect( bookshop ).toContainText( "Manual" );

	await firstBrew.getByRole( "button", { name: /Change category for Brew & Crumb, PJ/ } ).click();
	await page.getByRole( "button", { name: "Clear category" } ).click();
	await expect( firstBrew ).toContainText( "Uncategorised" );
	await expect( firstBrew ).toContainText( "Manual" );
	await page.getByRole( "button", { name: "Undo last data edit" } ).click();
	await expect( firstBrew ).toContainText( "Entertainment" );
	await firstBrew.getByRole( "button", { name: /Change category for Brew & Crumb, PJ/ } ).click();
	await page.getByRole( "button", { name: "Use automatic category" } ).click();
	await expect( firstBrew.getByRole( "button", { name: /current category Entertainment/ } ) ).toBeVisible();

	await page.getByText( "Fields and sample controls", { exact: true } ).click();
	await page.getByRole( "button", { name: "Rerun demo categorisation" } ).click();
	await expect( grab ).toContainText( "Petrol" );
	await expect( grab ).toContainText( "Manual" );
	await expect( secondBrew ).toContainText( "Entertainment" );
	await page.getByRole( "button", { name: "Add demo transaction" } ).click();
	const future = page.locator(
		'table[aria-label="Daily review transactions"] tr[data-transaction-id="added-1"]'
	);
	await expect( future ).toContainText( "Brew & Crumb, PJ" );
	await expect( future ).toContainText( "Entertainment" );
	await expect( future ).toContainText( "Auto" );

	await page.getByRole( "button", { name: "Add field" } ).click();
	const fieldDialog = page.getByRole( "dialog", { name: "Add field" } );
	await fieldDialog.getByLabel( "Field name" ).fill( "Purpose" );
	await chooseDialogOption( page, fieldDialog, "Field type", "Single select" );
	await chooseDialogOption( page, fieldDialog, "Choice source", /^Transaction categories · \d+ values$/ );
	await fieldDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	const dailyTable  = page.locator( 'table[aria-label="Daily review transactions"]' );
	await expect( dailyTable.getByRole( "columnheader", { name: "Purpose" } ) ).toBeVisible();
	const purpose     = dailyTable
		.locator( 'tr[data-transaction-id="tx-001"]' )
		.getByLabel( "Purpose for Shell Jalan Ampang" );
	await chooseFieldValue( page, purpose, "Food" );

	await selectTransactionView( page, "Monthly spending" );
	await expect( page.getByRole( "heading", { name: "October 2026 spending" } ) ).toBeVisible();
	const monthlyTable = page.locator( 'table[aria-label="Monthly spending transactions"]' );
	await expect( monthlyTable.getByRole( "columnheader", { name: "Purpose" } ) ).toHaveCount( 0 );
	const settings     = page.locator( "details[data-prototype-settings]" );
	if ( !( await settings.evaluate( ( element ) => ( element as HTMLDetailsElement ).open ) ) ) {
		await settings.getByText( "Fields and sample controls", { exact: true } ).click();
	}
	await expect( page.getByRole( "checkbox", { name: "Purpose" } ) ).not.toBeChecked();
	await page.getByRole( "checkbox", { name: "Purpose" } ).check();
	await expect(
		monthlyTable.locator( 'tr[data-transaction-id="tx-001"]' ).getByLabel( "Purpose for Shell Jalan Ampang" )
	).toHaveText( "Food" );

	await page.reload();
	await selectTransactionView( page, "Monthly spending" );
	const restoredTable = page.locator( 'table[aria-label="Monthly spending transactions"]' );
	await expect(
		restoredTable.locator( 'tr[data-transaction-id="tx-001"]' ).getByLabel( "Purpose for Shell Jalan Ampang" )
	).toHaveText( "Food" );
	await expect(
		page.locator( 'table[aria-label="Monthly spending transactions"] tr[data-transaction-id="tx-010"]' )
	).toContainText( "Health" );
	await expect(
		page.locator( 'table[aria-label="Monthly spending transactions"] tr[data-transaction-id="added-1"]' )
	).toContainText( "Entertainment" );
	await selectTransactionView( page, "Daily review" );
	await expect(
		page
			.locator( 'table[aria-label="Daily review transactions"] tr[data-transaction-id="tx-001"]' )
			.getByLabel( "Purpose for Shell Jalan Ampang" )
	).toHaveText( "Food" );

	await page.setViewportSize( { width: 390, height: 844 } );
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 390 );
	const mobileShell    = page.locator( '[data-mobile-record-id="tx-001"]' );
	const mobileCategory = mobileShell.getByRole( "button", {
		name: /Change category for Shell Jalan Ampang/,
	} );
	await mobileCategory.focus();
	await mobileCategory.click();
	const mobileDialog   = page.getByRole( "dialog", { name: "Choose category" } );
	await expect( mobileDialog.getByLabel( "Search categories" ) ).toBeFocused();
	await expect.poll( async () => page.evaluate( () => document.body.style.overflow ) ).toBe( "hidden" );
	await page.keyboard.press( "Escape" );
	await expect( mobileDialog ).toHaveCount( 0 );
	await expect( mobileCategory ).toBeFocused();
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 390 );
} );

test( "keeps the maximum seeded sample count valid and saved", async ( { page } ) => {
	const seededState                                         = createDefaultState();
	seededState.addedTransactions                             = Array.from( { length: MAX_ADDED_TRANSACTIONS }, ( _, index ) => ( {
		id: `added-${ index + 1 }`,
		merchant: `Cap sample ${ index + 1 }`,
		amount: 4.25,
		date: "2026-10-12",
		automaticCategory: null,
		suggestion: null,
	} ) );
	const maxPageSize                                         = 100;
	const totalRecords                                        = 12 + MAX_ADDED_TRANSACTIONS;
	const lastPageRows                                        = totalRecords - maxPageSize;
	const nextPage                                            = page.getByRole( "button", { name: "Next page", exact: true } );
	tableItems( seededState.viewLayouts.daily )[ 0 ].pageSize = maxPageSize;
	const validSeed                                           = restoreState( JSON.stringify( seededState ) );
	await page.addInitScript(
		( { key, state } ) => {
			if ( localStorage.getItem( key ) === null ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ key: STORAGE_KEY, state: validSeed }
	);
	await page.goto( "/prototypes/transaction-review" );

	const table      = page.locator( 'table[aria-label="Daily review transactions"]' );
	await expect( table.locator( "tbody tr" ) ).toHaveCount( maxPageSize );
	await nextPage.click();
	await expect( table.locator( "tbody tr" ) ).toHaveCount( lastPageRows );
	const lastSample = table.locator( 'tr[data-transaction-id="added-100"]' );
	await expect( lastSample ).toHaveCount( 1 );
	await lastSample.getByLabel( "Notes for Cap sample 100" ).fill( "saved at the sample limit" );
	await expect
		.poll( () =>
			page.evaluate( ( key ) => {
				const raw = localStorage.getItem( key );
				return raw ? JSON.parse( raw ).annotations[ "added-100" ]?.notes : null;
			}, STORAGE_KEY )
		)
		.toBe( "saved at the sample limit" );

	await page.reload();
	const restoredTable = page.locator( 'table[aria-label="Daily review transactions"]' );
	await expect( restoredTable.locator( "tbody tr" ) ).toHaveCount( maxPageSize );
	// The page is not saved, so a reload starts on page 1 again.
	await nextPage.click();
	await expect( restoredTable.locator( "tbody tr" ) ).toHaveCount( lastPageRows );
	await expect(
		restoredTable.locator( 'tr[data-transaction-id="added-100"]' ).getByLabel( "Notes for Cap sample 100" )
	).toHaveValue( "saved at the sample limit" );

	const settings = page.locator( "details[data-prototype-settings]" );
	if ( !( await settings.evaluate( ( element ) => ( element as HTMLDetailsElement ).open ) ) ) {
		await settings.getByText( "Fields and sample controls", { exact: true } ).click();
	}
	await expect( settings ).toContainText(
		`${ MAX_ADDED_TRANSACTIONS }/${ MAX_ADDED_TRANSACTIONS } sample transactions added`
	);
	await expect( settings.getByRole( "button", { name: "Add demo transaction", exact: true } ) ).toBeDisabled();
} );

test( "reuses saved lookup lists across fields, views, rename, and reload", async ( { page } ) => {
	await page.goto( "/prototypes/transaction-review" );
	await navigateWorkspace( page, "Lookups" );
	await expect( page.getByRole( "heading", { name: "Lookups", exact: true, level: 1 } ) ).toBeVisible();

	await page.getByLabel( "Lookup name" ).fill( "Future options" );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	const emptyListCard = page
		.getByRole( "article" )
		.filter( { has: page.getByRole( "heading", { name: "Future options", exact: true } ) } );

	await selectTransactionView( page, "Daily review" );
	await page.getByRole( "button", { name: "Add field" } ).click();
	let fieldDialog    = page.getByRole( "dialog", { name: "Add field" } );
	await fieldDialog.getByLabel( "Field name" ).fill( "Future option" );
	await chooseDialogOption( page, fieldDialog, "Field type", "Lookup" );
	await chooseDialogOption( page, fieldDialog, "Lookup list", "Future options · 0 values" );
	await fieldDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	const dailyTable   = page.locator( 'table[aria-label="Daily review transactions"]' );
	const futureOption = dailyTable
		.locator( 'tr[data-transaction-id="tx-001"]' )
		.getByLabel( "Future option for Shell Jalan Ampang" );
	await expect( futureOption ).toHaveText( "Choose future option…" );
	await futureOption.click();
	await expect( page.getByRole( "menu" ) ).toContainText( "No options yet" );
	await page.keyboard.press( "Escape" );

	await navigateWorkspace( page, "Lookups" );
	await emptyListCard.getByLabel( /Add values/ ).fill( "Planned" );
	await emptyListCard.getByRole( "button", { name: "Add values" } ).click();
	await selectTransactionView( page, "Daily review" );
	await chooseFieldValue( page, futureOption, "Planned" );

	await navigateWorkspace( page, "Lookups" );
	await page.getByLabel( "Lookup name" ).fill( "Travel types" );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	const travelCard = page
		.getByRole( "article" )
		.filter( { has: page.getByRole( "heading", { name: "Travel types", exact: true } ) } );
	await travelCard.getByLabel( /Add values/ ).fill( "Bus\nTaxi" );
	await travelCard.getByRole( "button", { name: "Add values" } ).click();

	await selectTransactionView( page, "Daily review" );
	await page.getByRole( "button", { name: "Add field" } ).click();
	fieldDialog      = page.getByRole( "dialog", { name: "Add field" } );
	await fieldDialog.getByLabel( "Field name" ).fill( "Travel mode" );
	await chooseDialogOption( page, fieldDialog, "Field type", "Lookup" );
	await chooseDialogOption( page, fieldDialog, "Lookup list", "Travel types · 2 values" );
	await fieldDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
	const travelMode = dailyTable
		.locator( 'tr[data-transaction-id="tx-001"]' )
		.getByLabel( "Travel mode for Shell Jalan Ampang" );
	await chooseFieldValue( page, travelMode, "Bus" );

	await selectTransactionView( page, "Monthly spending" );
	const settings      = page.locator( "details[data-prototype-settings]" );
	if ( !( await settings.evaluate( ( element ) => ( element as HTMLDetailsElement ).open ) ) ) {
		await settings.getByText( "Fields and sample controls", { exact: true } ).click();
	}
	await page.getByRole( "checkbox", { name: "Travel mode" } ).check();
	const monthlyTravel = page
		.locator( 'table[aria-label="Monthly spending transactions"]' )
		.locator( 'tr[data-transaction-id="tx-001"]' )
		.getByLabel( "Travel mode for Shell Jalan Ampang" );
	await expect( monthlyTravel ).toHaveText( "Bus" );

	await navigateWorkspace( page, "Lookups" );
	const currentTravelCard = page
		.getByRole( "article" )
		.filter( { has: page.getByRole( "heading", { name: "Travel types", exact: true } ) } );
	await currentTravelCard.getByRole( "button", { name: "Rename list" } ).click();
	await currentTravelCard.getByLabel( "New list name" ).fill( "Trip modes" );
	await currentTravelCard.getByRole( "button", { name: "Save name" } ).click();
	const renamedCard       = page
		.getByRole( "article" )
		.filter( { has: page.getByRole( "heading", { name: "Trip modes", exact: true } ) } );
	await renamedCard.getByLabel( /Add values/ ).fill( "Train" );
	await renamedCard.getByRole( "button", { name: "Add values" } ).click();
	await expect( renamedCard ).toContainText( "Bus" );
	await expect( renamedCard ).toContainText( "Taxi" );
	await expect( renamedCard ).toContainText( "Train" );

	await selectTransactionView( page, "Monthly spending" );
	await expect( monthlyTravel ).toHaveText( "Bus" );
	await monthlyTravel.click();
	await expect( page.getByRole( "menuitemradio", { name: "Train", exact: true } ) ).toHaveCount( 1 );
	await page.keyboard.press( "Escape" );
	await page.reload();
	await navigateWorkspace( page, "Lookups" );
	const restoredTripModes = page
		.getByRole( "article" )
		.filter( { has: page.getByRole( "heading", { name: "Trip modes", exact: true } ) } );
	await expect( restoredTripModes ).toContainText( "Bus" );
	await expect( restoredTripModes ).toContainText( "Taxi" );
	await expect( restoredTripModes ).toContainText( "Train" );
	await selectTransactionView( page, "Monthly spending" );
	const restoredTravel    = page
		.locator( 'table[aria-label="Monthly spending transactions"]' )
		.locator( 'tr[data-transaction-id="tx-001"]' )
		.getByLabel( "Travel mode for Shell Jalan Ampang" );
	await expect( restoredTravel ).toHaveText( "Bus" );

	await page.setViewportSize( { width: 390, height: 844 } );
	const menu   = page.getByRole( "button", { name: "Menu" } );
	await menu.click();
	const drawer = page.getByRole( "dialog", { name: "Workspace menu" } );
	await expect( drawer ).toBeVisible();
	await expect( drawer.getByRole( "button", { name: "Transactions" } ) ).toBeFocused();
	await expect.poll( async () => page.evaluate( () => document.body.style.overflow ) ).toBe( "hidden" );
	await page.keyboard.press( "Escape" );
	await expect( drawer ).toHaveCount( 0 );
	await expect( menu ).toBeFocused();
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 390 );
	await menu.click();
	await page
		.getByRole( "dialog", { name: "Workspace menu" } )
		.getByRole( "button", { name: "Lookups" } )
		.click();
	await expect( page.getByRole( "heading", { name: "Lookups", exact: true, level: 1 } ) ).toBeVisible();
	await expect( page.getByRole( "dialog", { name: "Workspace menu" } ) ).toHaveCount( 0 );
	await expect( menu ).toBeFocused();
	await expect( page.locator( "body" ) ).toHaveJSProperty( "scrollWidth", 390 );
	await page.getByLabel( "Lookup name" ).fill( "W".repeat( 40 ) );
	await page.getByRole( "button", { name: "Create lookup" } ).click();
	for ( const width of [ 390, 320 ] ) {
		await page.setViewportSize( { width, height: 844 } );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
	}
} );

test( "migrates legacy fields without saved lookups and preserves annotations", () => {
	const legacy       = JSON.parse( JSON.stringify( createDefaultState() ) ) as Record<string, unknown>;
	delete legacy.lookups;
	legacy.fields      = [
		{
			id: "field-legacy-project",
			label: "Legacy project",
			type: "lookup",
			options: [],
			optionsFromCategories: false,
		},
		{
			id: "field-legacy-purpose",
			label: "Legacy purpose",
			type: "single-select",
			options: [],
			optionsFromCategories: true,
		},
	];
	legacy.annotations = {
		"tx-001": { "field-legacy-project": "Atlas launch", "field-legacy-purpose": "Petrol" },
	};
	const restored     = restoreState( JSON.stringify( legacy ) );
	expect( restored.lookups.some( ( lookup ) => lookup.id === "projects" ) ).toBe( true );
	expect( restored.fields[ 0 ].lookupId ).toBe( "projects" );
	expect( restored.annotations[ "tx-001" ] ).toEqual( {
		"field-legacy-project": "Atlas launch",
		"field-legacy-purpose": "Petrol",
	} );
	expect( fieldOptions( restored.fields[ 0 ], restored ) ).toContain( "Atlas launch" );
	expect( fieldOptions( restored.fields[ 1 ], restored ) ).toContain( "Petrol" );
	for ( const lookupId of [ "", "lookup-missing" ] ) {
		const invalid                                                      = JSON.parse( JSON.stringify( legacy ) ) as Record<string, unknown>;
		invalid.lookups                                                    = createDefaultState().lookups;
		( invalid.fields as Array<Record<string, unknown>> )[ 0 ].lookupId = lookupId;
		expect( () => restoreState( JSON.stringify( invalid ) ) ).toThrow();
	}
} );

test( "Smart Lookup imports rules, confirms and overrides values, updates review counts, and persists", async ( {
	page,
} ) => {
	const state  = createDefaultState();
	state.fields = [
		{
			id: "field-project",
			label: "Project",
			type: "lookup",
			options: [],
			optionsFromCategories: false,
			lookupId: "projects",
		},
	];
	state.visibility.daily.push( "field-project" );
	await page.addInitScript(
		( { state, key } ) => {
			if ( localStorage.getItem( key ) === null ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ state, key: STORAGE_KEY }
	);
	await page.goto( "/prototypes/transaction-review" );

	const shellRow          = page.locator( 'table tr[data-transaction-id="tx-001"]' );
	const defaultProject    = shellRow.getByLabel( "Project for Shell Jalan Ampang" );
	await expect( defaultProject ).toHaveText( "Choose project…" );
	const categoryConfig    = await openFieldSettings( page, "Category" );
	await categoryConfig.getByLabel( "Enable smart Lookup" ).check();
	await categoryConfig.getByText( /^Suggestion rules/ ).click();
	const existingFoodGroup = categoryConfig.locator( "details" ).filter( { hasText: /^Food/ } ).first();
	await existingFoodGroup.locator( "summary" ).first().click();
	await existingFoodGroup.getByLabel( "Add keyword for Food" ).fill( "cafe" );
	await existingFoodGroup.getByLabel( "Add keyword for Food" ).press( "Enter" );
	const categoryJson      = {
		version: 1,
		sourceFields: [ "merchant" ],
		rules: [
			{ option: "Food", keywords: [ "brew", "bistro", "cafe", "mcd" ], match: "contains" },
			{ option: "Petrol", keywords: [ "cafe" ], match: "contains" },
		],
	};
	await categoryConfig.getByLabel( "Paste / Import JSON" ).fill( JSON.stringify( categoryJson ) );
	await categoryConfig.getByRole( "button", { name: "Preview import" } ).click();
	await expect( categoryConfig ).toContainText(
		"2 option groups · 5 keywords · 0 duplicate keywords in JSON removed"
	);
	await expect( categoryConfig ).toContainText(
		"Merge adds 4 new keywords, keeps 1 existing keyword, and skips 1 duplicate keyword."
	);
	await expect( categoryConfig ).toContainText( "Cross-option conflicts after merge: Food|Petrol." );
	await expect( categoryConfig ).toContainText(
		"Replace uses 5 imported keywords (4 new and 1 already present), and removes 0 current keywords not in the import."
	);
	await existingFoodGroup.getByLabel( "Add keyword for Food" ).fill( "retained-keyword" );
	await existingFoodGroup.getByLabel( "Add keyword for Food" ).press( "Enter" );
	await expect( categoryConfig ).toContainText( "and removes 1 current keyword not in the import." );
	await categoryConfig.getByRole( "button", { name: "Merge" } ).click();
	await expect(
		categoryConfig.getByRole( "button", { name: "Remove retained-keyword from Food suggestions" } )
	).toBeVisible();

	await saveFieldSettings( page );
	const brewRow            = page.locator( 'table tr[data-transaction-id="tx-007"]' );
	await expect( brewRow ).toContainText( "Needs review" );
	await expect( brewRow.getByText( /^Suggested/ ) ).toHaveCount( 0 );
	await expect(
		brewRow.getByRole( "button", { name: "Confirm Food suggestion for Brew & Crumb, PJ" } )
	).toBeVisible();
	const needsReviewTab     = page.getByRole( "tab", { name: /^Needs review/ } );
	const beforeStatusChange = Number( await needsReviewTab.locator( "span" ).innerText() );
	await brewRow.getByRole( "button", { name: /Change category for Brew & Crumb/ } ).click();
	const categoryDialog     = page.getByRole( "dialog", { name: "Choose category" } );
	await expect( categoryDialog.getByRole( "region", { name: "Suggested category" } ) ).toContainText(
		"matched “brew”"
	);
	await chooseDialogOption( page, categoryDialog, "Record review status", "Reviewed" );
	await expect
		.poll( async () => Number( await needsReviewTab.locator( "span" ).innerText() ) )
		.toBe( beforeStatusChange - 1 );
	await page.keyboard.press( "Escape" );
	await brewRow.getByRole( "button", { name: "Confirm Food suggestion for Brew & Crumb, PJ" } ).click();
	await expect( brewRow.getByText( "Suggested", { exact: true } ) ).toHaveCount( 0 );
	const confirmed          = await page.evaluate(
		( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ),
		STORAGE_KEY
	);
	expect( confirmed.lookupAssignments[ "tx-007" ].category ).toMatchObject( {
		origin: "suggestion",
		confirmation: "confirmed",
	} );

	const secondBrew           = page.locator( 'table tr[data-transaction-id="tx-008"]' );
	await secondBrew.getByRole( "button", { name: /Change category for Brew & Crumb/ } ).click();
	const secondCategoryDialog = page.getByRole( "dialog", { name: "Choose category" } );
	await secondCategoryDialog.getByText( "Advanced actions", { exact: true } ).click();
	await secondCategoryDialog.getByRole( "button", { name: "Dismiss suggestion" } ).click();
	await expect( secondBrew.getByRole( "button", { name: /current category Uncategorised/ } ) ).toBeVisible();
	await expect(
		secondBrew.getByRole( "button", { name: "Confirm Food suggestion for Brew & Crumb, PJ" } )
	).toHaveCount( 0 );
	await expect
		.poll( async () =>
			page.evaluate( ( key ) => {
				const saved = JSON.parse( localStorage.getItem( key ) ?? "{}" );
				return saved.lookupAssignments?.[ "tx-008" ]?.category?.suppressedFingerprint;
			}, STORAGE_KEY )
		)
		.toBeTruthy();
	await page.reload();
	await expect( secondBrew.getByRole( "button", { name: /current category Uncategorised/ } ) ).toBeVisible();
	const dismissed            = await page.evaluate(
		( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ),
		STORAGE_KEY
	);
	expect( dismissed.lookupAssignments[ "tx-008" ].category.suppressedFingerprint ).toBeTruthy();
	await page.getByRole( "tab", { name: /^Suggested/ } ).click();
	await expect(
		page
			.getByRole( "table", { name: "Daily review transactions" } )
			.getByText( "No suggested transactions", { exact: true } )
	).toBeVisible();
	await page.getByRole( "tab", { name: /^All/ } ).click();
	await openFieldSettings( page, "Category" );
	await categoryConfig.getByText( /^Suggestion rules/ ).click();
	const foodGroup            = categoryConfig.locator( "details" ).filter( { hasText: /^Food/ } ).first();
	await foodGroup.locator( "summary" ).click();
	await foodGroup.getByLabel( "Add keyword for Food" ).fill( "pj" );
	await foodGroup.getByLabel( "Add keyword for Food" ).press( "Enter" );
	await saveFieldSettings( page );
	await expect(
		secondBrew.getByRole( "button", { name: "Confirm Food suggestion for Brew & Crumb, PJ" } )
	).toBeVisible();

	const projectConfig = await openFieldSettings( page, "Project" );
	await projectConfig.getByLabel( "Enable smart Lookup" ).check();
	await projectConfig.getByText( /^Suggestion rules/ ).click();
	const projectJson   = {
		version: 1,
		sourceFields: [ "merchant" ],
		rules: [ { option: "Atlas launch", keywords: [ "shell" ], match: "contains" } ],
	};
	await projectConfig.getByLabel( "Paste / Import JSON" ).fill( JSON.stringify( projectJson ) );
	await projectConfig.getByRole( "button", { name: "Preview import" } ).click();
	await projectConfig.getByRole( "button", { name: "Merge" } ).click();
	const atlasGroup    = projectConfig
		.locator( "details" )
		.filter( { hasText: /^Atlas launch/ } )
		.first();
	await atlasGroup.locator( "summary" ).click();
	await atlasGroup.getByLabel( "Add keyword for Atlas launch" ).fill( "terminal" );
	await atlasGroup.getByLabel( "Add keyword for Atlas launch" ).press( "Enter" );
	await expect(
		page.getByRole( "button", { name: "Remove terminal from Atlas launch suggestions" } )
	).toBeVisible();
	await page.getByRole( "button", { name: "Remove terminal from Atlas launch suggestions" } ).click();

	await saveFieldSettings( page );
	await expect(
		shellRow.getByRole( "button", { name: "Confirm Atlas launch suggestion for Shell Jalan Ampang" } )
	).toBeVisible();
	const rowTwo             = page.locator( 'table tr[data-transaction-id="tx-002"]' );
	const beforeReviewUpdate = Number( await needsReviewTab.locator( "span" ).innerText() );
	await rowTwo.getByRole( "button", { name: /Change Project for Shell Jalan Ampang/ } ).click();
	const projectPicker      = page.getByRole( "dialog", { name: "Choose Project" } );
	await chooseDialogOption( page, projectPicker, "Record review status", "Needs review" );
	await expect
		.poll( async () => Number( await needsReviewTab.locator( "span" ).innerText() ) )
		.toBe( beforeReviewUpdate + 1 );
	await projectPicker.getByRole( "button", { name: "Client onboarding", exact: true } ).click();
	await expect( rowTwo.getByRole( "button", { name: /current Project Client onboarding/ } ) ).toBeVisible();
	await expect( rowTwo.getByText( "Suggested", { exact: true } ) ).toHaveCount( 0 );

	await page.reload();
	await expect( brewRow ).toContainText( "Food" );
	await expect( brewRow.getByText( "Suggested", { exact: true } ) ).toHaveCount( 0 );
	await expect( rowTwo.getByRole( "button", { name: /current Project Client onboarding/ } ) ).toBeVisible();
	await expect
		.poll( async () => Number( await needsReviewTab.locator( "span" ).innerText() ) )
		.toBe( beforeReviewUpdate + 1 );
	await page.screenshot( { path: "test-results/screenshots/smart-lookup-desktop.png", fullPage: true } );
	await page.setViewportSize( { width: 390, height: 844 } );
	const mobileShell = page
		.locator( "article" )
		.filter( { has: page.getByText( "2026-10-02", { exact: true } ) } );
	await mobileShell.getByRole( "button", { name: /Change Project for Shell Jalan Ampang/ } ).click();
	await expect( page.getByRole( "dialog", { name: "Choose Project" } ) ).toBeVisible();
	await page.screenshot( { path: "test-results/screenshots/smart-lookup-mobile.png", fullPage: true } );
	await page.keyboard.press( "Escape" );
	await page.setViewportSize( { width: 1280, height: 900 } );
	const stored      = await page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ), STORAGE_KEY );
	expect( stored.suggestionSettings[ "field-project" ].rules[ 0 ].optionId ).toMatch( /^option-/ );
	expect( stored.lookupAssignments[ "tx-002" ][ "field-project" ] ).toMatchObject( {
		origin: "manual",
		confirmation: "confirmed",
	} );

	await openFieldSettings( page, "Category" );
	await categoryConfig.getByLabel( "Enable smart Lookup" ).uncheck();
	await saveFieldSettings( page );
	await openFieldSettings( page, "Project" );
	await projectConfig.getByLabel( "Enable smart Lookup" ).uncheck();
	await saveFieldSettings( page );
	await expect( rowTwo.getByLabel( "Project for Shell Jalan Ampang" ) ).toHaveText( "Client onboarding" );
	await expect( shellRow.getByLabel( "Project for Shell Jalan Ampang" ) ).toHaveText( "Choose project…" );
	const disabledState = await page.evaluate(
		( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ),
		STORAGE_KEY
	);
	expect( disabledState.suggestionSettings[ "field-project" ] ).toMatchObject( { enabled: false } );
	expect( disabledState.suggestionSettings[ "field-project" ].rules ).toHaveLength( 1 );
} );

test( "table settings disclosure follows the shared responsive pattern", async ( { page } ) => {
	await page.goto( "/prototypes/transaction-review" );
	const settings = page.locator( "details[data-prototype-settings]" );
	const trigger  = settings.locator( ":scope > summary" );
	const panel    = page.locator( "#transaction-settings-panel" );
	await expect( settings ).toHaveJSProperty( "open", false );
	await expect( page.getByRole( "checkbox", { name: "Reimbursable", exact: true } ) ).toHaveCount( 0 );
	await expect( trigger ).toHaveCSS( "min-height", "56px" );
	await trigger.focus();
	await page.keyboard.press( "Enter" );
	await expect( settings ).toHaveJSProperty( "open", true );
	await expect( trigger ).toBeFocused();
	await expect( panel ).toBeVisible();
	await expect( panel ).toHaveCSS( "opacity", "1" );
	await expect( settings.getByRole( "checkbox", { name: "Reimbursable", exact: true } ) ).toBeVisible();
	await expect( panel ).toHaveAttribute( "aria-hidden", "false" );
	await expect( settings.getByLabel( "Enable smart Lookup" ) ).toHaveCount( 0 );

	await trigger.focus();
	await page.keyboard.press( "Enter" );
	await expect( settings ).toHaveJSProperty( "open", false );
	await expect( trigger ).toBeFocused();
	await expect( panel ).toHaveAttribute( "aria-hidden", "true" );
	await expect( page.getByRole( "checkbox", { name: "Enable smart Lookup" } ) ).toHaveCount( 0 );

	for ( const width of [ 1280, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 900 } );
		await trigger.focus();
		await page.keyboard.press( "Enter" );
		await expect( panel ).toBeVisible();
		await expect( panel ).toHaveCSS( "opacity", "1" );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		if ( width === 1280 || width === 390 ) {
			await settings.screenshot( {
				path: `test-results/screenshots/transaction-settings-${ width === 1280 ? "desktop" : "mobile" }.png`,
			} );
		}
		await trigger.focus();
		await page.keyboard.press( "Enter" );
		await expect( settings ).toHaveJSProperty( "open", false );
	}

	await page.emulateMedia( { reducedMotion: "reduce" } );
	await trigger.focus();
	await page.keyboard.press( "Enter" );
	await expect( settings ).toHaveJSProperty( "open", true );
	await expect( panel ).toHaveCSS( "transition-duration", "0.1s" );
	await expect( settings.locator( "svg" ) ).toHaveCSS( "transition-duration", "0s" );
} );

test( "lookup creation and table editing share smart settings without losing saved values", async ( {
	page,
} ) => {
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
	await page.getByRole( "button", { name: "Add field", exact: true } ).click();
	const add     = page.getByRole( "dialog", { name: "Add field", exact: true } );
	await add.getByLabel( "Field name", { exact: true } ).fill( "Client project" );
	await chooseDialogOption( page, add, "Field type", "Lookup" );
	await expect( add.getByLabel( "Enable smart Lookup" ) ).not.toBeChecked();
	await expect( add.getByText( /^Suggestion rules/ ) ).toHaveCount( 0 );
	await add.getByLabel( "Enable smart Lookup" ).check();
	await add.getByText( /^Suggestion rules/ ).click();
	const atlas   = add
		.locator( "details" )
		.filter( { hasText: /^Atlas launch/ } )
		.first();
	await atlas.locator( "summary" ).click();
	await atlas.getByLabel( "Add keyword for Atlas launch" ).fill( "shell" );
	await atlas.getByLabel( "Add keyword for Atlas launch" ).press( "Enter" );
	await expect( add ).toBeVisible();
	await expect(
		add.getByRole( "button", { name: "Remove shell from Atlas launch suggestions" } )
	).toBeVisible();
	await add.getByRole( "checkbox", { name: "Merchant", exact: true } ).uncheck();
	await add.getByRole( "button", { name: "Add field", exact: true } ).click();
	await expect( add.getByRole( "alert" ) ).toHaveText( "Select at least one source field for smart Lookup." );
	await add.getByRole( "checkbox", { name: "Merchant", exact: true } ).check();
	await add.getByRole( "button", { name: "Add field", exact: true } ).click();
	const row     = page.locator( 'table tr[data-transaction-id="tx-001"]' );
	await row
		.getByRole( "button", { name: "Confirm Atlas launch suggestion for Shell Jalan Ampang", exact: true } )
		.click();
	const before  = await page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ), STORAGE_KEY );
	const fieldId = before.fields[ 0 ].id;
	const edit    = await openFieldSettings( page, "Client project" );
	await expect( edit.getByLabel( "Enable smart Lookup" ) ).toBeChecked();
	await edit.getByLabel( "Enable smart Lookup" ).uncheck();
	await edit.getByLabel( "Field name", { exact: true } ).fill( "Discard this name" );
	await edit.getByRole( "button", { name: "Cancel", exact: true } ).click();
	const table   = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await expect( table.getByRole( "button", { name: "Edit Client project", exact: true } ) ).toBeVisible();
	await table.getByRole( "button", { name: "Edit Client project", exact: true } ).click();
	await expect( edit.getByLabel( "Enable smart Lookup" ) ).toBeChecked();
	await edit.getByLabel( "Field name", { exact: true } ).fill( "Category" );
	await edit.getByRole( "button", { name: "Save field", exact: true } ).click();
	await expect( edit.getByRole( "alert" ) ).toHaveText( "A field with that name already exists." );
	await edit.getByLabel( "Field name", { exact: true } ).fill( "Delivery project" );
	await edit.getByLabel( "Enable smart Lookup" ).uncheck();
	await saveFieldSettings( page );
	await expect( row.getByLabel( "Delivery project for Shell Jalan Ampang", { exact: true } ) ).toHaveText(
		"Atlas launch"
	);
	await page.reload();
	await expect( row.getByLabel( "Delivery project for Shell Jalan Ampang", { exact: true } ) ).toHaveText(
		"Atlas launch"
	);
	const after   = await page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ), STORAGE_KEY );
	expect( restoreState( JSON.stringify( after ) ).fields[ 0 ].id ).toBe( fieldId );
	expect( after.suggestionSettings[ fieldId ].enabled ).toBe( false );
	expect( after.suggestionSettings[ fieldId ].rules ).toEqual( before.suggestionSettings[ fieldId ].rules );
	expect( after.lookupAssignments ).toEqual( before.lookupAssignments );
	await page.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await table.getByRole( "checkbox", { name: "Delivery project", exact: true } ).uncheck();
	await table.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( page.getByRole( "columnheader", { name: "Delivery project", exact: true } ) ).toHaveCount( 0 );
	await selectTransactionView( page, "Monthly spending" );
	await page.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await expect( table.getByRole( "checkbox", { name: "Delivery project", exact: true } ) ).not.toBeChecked();
	await table.getByRole( "checkbox", { name: "Delivery project", exact: true } ).check();
	await table.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( row.getByLabel( "Delivery project for Shell Jalan Ampang", { exact: true } ) ).toHaveText(
		"Atlas launch"
	);
	await selectTransactionView( page, "Daily review" );
	await expect( page.getByRole( "columnheader", { name: "Delivery project", exact: true } ) ).toHaveCount( 0 );
	for ( const width of [ 1280, 390, 320 ] ) {
		await page.setViewportSize( { width, height: 900 } );
		await page.getByRole( "button", { name: "Edit table", exact: true } ).click();
		await expect( table ).toBeVisible();
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		if ( width !== 320 ) {
			await table.screenshot( { path: `test-results/screenshots/edit-table-${ width }.png` } );
		}
		await table.getByRole( "button", { name: "Edit Category", exact: true } ).click();
		await expect( edit.getByLabel( "Field name", { exact: true } ) ).toHaveValue( "Category" );
		await expect( edit.getByLabel( "Enable smart Lookup" ) ).not.toBeChecked();
		await edit.getByLabel( "Enable smart Lookup" ).check();
		await edit.getByText( /^Suggestion rules/ ).click();
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", width );
		if ( width !== 320 ) {
			await edit.screenshot( { path: `test-results/screenshots/edit-lookup-${ width }.png` } );
		}
		await edit.getByRole( "button", { name: "Back to edit table", exact: true } ).click();
		await expect( table ).toBeVisible();
		await page.keyboard.press( "Escape" );
		await expect( page.getByRole( "button", { name: "Edit table", exact: true } ) ).toBeFocused();
	}
} );

test( "field editor separates back from close and deletes custom fields safely", async ( { page } ) => {
	const state                                 = createDefaultState();
	state.fields                                = [
		{
			id: "field-description",
			label: "Description",
			type: "text",
			options: [],
			optionsFromCategories: false,
		},
		{
			id: "field-project",
			label: "Project",
			type: "lookup",
			lookupId: "projects",
			options: [],
			optionsFromCategories: false,
		},
	];
	state.visibility.daily.push( "field-description", "field-project" );
	state.visibility.monthly.push( "field-description", "field-project" );
	const option                                = state.lookupOptions.projects[ 0 ];
	state.annotations[ "tx-001" ]               = {
		"field-description": "shell",
		"field-project": option.label,
		notes: "Keep this note",
	};
	state.lookupAssignments[ "tx-001" ]         = {
		"field-project": { optionId: option.id, origin: "manual", confirmation: "confirmed" },
	};
	state.suggestionSettings[ "field-project" ] = {
		lookupId: "projects",
		enabled: true,
		sourceFieldIds: [ "field-description" ],
		rules: [ { id: "rule-shell", optionId: option.id, keywords: [ "shell" ], match: "contains" } ],
	};
	await page.addInitScript(
		( { state, key } ) => {
			if ( localStorage.getItem( key ) === null ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ state, key: STORAGE_KEY }
	);
	await page.goto( "/prototypes/transaction-review" );
	const edit                                  = await openFieldSettings( page, "Project" );
	await edit.getByText( /^Suggestion rules/ ).click();
	const fieldName                             = await edit.getByLabel( "Field name", { exact: true } ).boundingBox();
	const rules                                 = await edit.getByText( /^Suggestion rules/ ).boundingBox();
	expect( rules!.x ).toBeGreaterThan( fieldName!.x + fieldName!.width );
	expect( ( await edit.boundingBox() )!.width ).toBeGreaterThan( 900 );
	const save                                  = await edit.getByRole( "button", { name: "Save field", exact: true } ).boundingBox();
	const cancel                                = await edit.getByRole( "button", { name: "Cancel", exact: true } ).boundingBox();
	expect( save!.x ).toBeGreaterThan( cancel!.x );
	expect( save!.x + save!.width ).toBeGreaterThan( rules!.x + rules!.width - 30 );
	await edit.getByLabel( "Field name", { exact: true } ).fill( "Discard this draft" );
	await edit.getByRole( "button", { name: "Back to edit table", exact: true } ).click();
	const table                                 = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await expect( table.getByRole( "button", { name: "Delete Category", exact: true } ) ).toBeDisabled();
	const pen                                   = table.getByRole( "button", { name: "Edit Project", exact: true } );
	const bin                                   = table.getByRole( "button", { name: "Delete Project", exact: true } );
	await expect( pen.locator( "svg" ) ).toHaveCount( 1 );
	await expect( pen ).toHaveText( "" );
	expect( ( await bin.boundingBox() )!.x ).toBeGreaterThan( ( await pen.boundingBox() )!.x );
	const done                                  = await table.getByRole( "button", { name: "Done", exact: true } ).boundingBox();
	const tableBox                              = ( await table.boundingBox() )!;
	expect( done!.x + done!.width ).toBeGreaterThan( tableBox.x + tableBox.width - 30 );
	await pen.click();
	await expect( edit.getByLabel( "Field name", { exact: true } ) ).toHaveValue( "Project" );
	await edit.getByLabel( "Field name", { exact: true } ).fill( "Discard X draft" );
	await edit.getByRole( "button", { name: "Close edit field", exact: true } ).click();
	await expect( page.getByRole( "dialog" ) ).toHaveCount( 0 );
	await expect( page.getByRole( "button", { name: "Edit table", exact: true } ) ).toBeFocused();
	await openFieldSettings( page, "Project" );
	await page.keyboard.press( "Escape" );
	await expect( page.getByRole( "dialog" ) ).toHaveCount( 0 );
	await page.getByRole( "button", { name: "Edit table", exact: true } ).click();
	page.once( "dialog", ( dialog ) => dialog.dismiss() );
	await table.getByRole( "button", { name: "Delete Description", exact: true } ).click();
	await expect( table.getByRole( "button", { name: "Edit Description", exact: true } ) ).toBeVisible();
	page.once( "dialog", ( dialog ) => dialog.accept() );
	await table.getByRole( "button", { name: "Delete Description", exact: true } ).click();
	await expect( table.getByRole( "button", { name: "Edit Description", exact: true } ) ).toHaveCount( 0 );
	await expect( table.getByRole( "heading", { name: "Edit table", exact: true } ) ).toBeFocused();
	const withoutSource                         = await page.evaluate(
		( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ),
		STORAGE_KEY
	);
	expect( restoreState( JSON.stringify( withoutSource ) ).suggestionSettings[ "field-project" ] ).toMatchObject( {
		enabled: false,
		sourceFieldIds: [],
	} );
	page.once( "dialog", ( dialog ) => dialog.accept() );
	await bin.click();
	await expect( pen ).toHaveCount( 0 );
	await table.getByRole( "button", { name: "Done", exact: true } ).click();
	const removed                               = await page.evaluate( ( key ) => JSON.parse( localStorage.getItem( key ) ?? "{}" ), STORAGE_KEY );
	expect( restoreState( JSON.stringify( removed ) ).fields ).toHaveLength( 0 );
	expect( removed.annotations[ "tx-001" ] ).toEqual( { notes: "Keep this note" } );
	expect( removed.lookupAssignments[ "tx-001" ] ).toEqual( {} );
	expect( removed.lookups ).toEqual( state.lookups );
	await page.getByRole( "button", { name: "Undo last data edit", exact: true } ).click();
	await page.reload();
	await openFieldSettings( page, "Project" );
	await expect( edit.getByLabel( "Enable smart Lookup" ) ).not.toBeChecked();
	await edit.getByRole( "button", { name: "Close edit field", exact: true } ).click();
} );
