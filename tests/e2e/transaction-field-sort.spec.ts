import { test, expect, type Page, type Locator } from "@playwright/test";
import {
	createDefaultState,
	restoreState,
	STORAGE_KEY,
} from "../../src/app/prototypes/transaction-review/model";

async function openFields( page: Page ) {
	const state                   = createDefaultState();
	state.viewLayouts.daily.items.push( { kind: "table", id: "other", title: "Other table", span: "full" } );
	state.visibility.other        = [ "notes" ];
	state.preFilters.other        = [];
	state.annotations[ "tx-001" ] = { notes: "Keep this note" };
	await page.addInitScript(
		( { state, key } ) => {
			if ( !localStorage.getItem( key ) ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ state, key: STORAGE_KEY }
	);
	await page.goto( "/prototypes/transaction-review" );
	await page
		.locator( '[data-table-id="daily"]' )
		.getByRole( "button", { name: "Edit table", exact: true } )
		.click();
	return page.getByRole( "dialog", { name: "Edit table", exact: true } );
}

async function order( editor: Locator ) {
	return editor
		.locator( "[data-field-id]" )
		.evaluateAll( ( rows ) => rows.map( ( row ) => row.getAttribute( "data-field-id" ) ) );
}

async function center( locator: Locator ) {
	const rect = await locator.boundingBox();
	if ( !rect ) {
		throw new Error( "Missing field grip" );
	}
	return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

test( "keyboard field sorting updates columns, preserves hidden positions and saves independently", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1280, height: 1000 } );
	const editor   = await openFields( page );
	const handle   = editor.getByRole( "button", { name: "Reorder Notes", exact: true } );
	await handle.focus();
	for ( const position of [ 2, 1 ] ) {
		await page.keyboard.press( "Space" );
		await expect( editor.locator( "[data-field-drag-preview]" ) ).toBeVisible();
		await expect(
			editor.getByRole( "status" ).filter( { hasText: `Notes over position ${ position + 1 } of 3.` } )
		).toBeVisible();
		// dnd-kit attaches the keyboard listener on the next timer turn.
		await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
		await page.keyboard.press( "ArrowUp" );
		await expect(
			editor.getByRole( "status" ).filter( { hasText: `Notes over position ${ position } of 3.` } )
		).toBeVisible();
		await page.keyboard.press( "Space" );
		await expect( handle ).toBeFocused();
		await expect( editor.locator( "[data-field-drag-preview]" ) ).toHaveCount( 0 );
	}
	await expect.poll( () => order( editor ) ).toEqual( [ "notes", "category", "reimbursable" ] );
	await page.keyboard.press( "Space" );
	await expect( editor.locator( "[data-field-drag-preview]" ) ).toBeVisible();
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "Escape" );
	await expect( editor ).toBeVisible();
	await expect( editor.locator( "[data-field-drag-preview]" ) ).toHaveCount( 0 );
	await expect( handle ).toBeFocused();
	await editor.getByRole( "checkbox", { name: "Notes", exact: true } ).uncheck();
	await editor.getByRole( "checkbox", { name: "Notes", exact: true } ).check();
	await expect.poll( () => order( editor ) ).toEqual( [ "notes", "category", "reimbursable" ] );
	await expect( editor.getByRole( "button", { name: "Delete Category", exact: true } ) ).toBeDisabled();
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	const original = page.locator( '[data-table-id="daily"]' );
	await expect( original.getByRole( "columnheader" ) ).toHaveText( [
		"Merchant",
		"Date created",
		"Amount",
		"Notes",
		"Category and source",
		"Reimbursable",
	] );
	await expect( page.locator( '[data-table-id="other"]' ).getByRole( "columnheader" ) ).toHaveText( [
		"Merchant",
		"Date created",
		"Amount",
		"Category and source",
		"Notes",
	] );
	await expect( original.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ).first() ).toHaveValue(
		"Keep this note"
	);
	await page.reload();
	await original.getByRole( "button", { name: "Edit table", exact: true } ).click();
	await expect.poll( () => order( editor ) ).toEqual( [ "notes", "category", "reimbursable" ] );
	const saved    = await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY );
	expect( restoreState( saved ).fieldOrder.daily ).toEqual( [ "notes", "category", "reimbursable" ] );
	await editor.screenshot( { path: "test-results/screenshots/field-sort-desktop.png" } );
} );

test( "pointer field sorting stays inside the dialog and Escape cancels without closing it", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1280, height: 1000 } );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	const editor       = await openFields( page );
	const categoryGrip = editor.getByRole( "button", { name: "Reorder Category", exact: true } );
	const notesGrip    = editor.getByRole( "button", { name: "Reorder Notes", exact: true } );
	const drag         = async () => {
		await notesGrip.scrollIntoViewIfNeeded();
		await categoryGrip.scrollIntoViewIfNeeded();
		const start = await center( categoryGrip );
		const end   = await center( notesGrip );
		await page.mouse.move( start.x, start.y );
		await page.mouse.down();
		await page.mouse.move( start.x, start.y + 10, { steps: 3 } );
		await expect( editor.locator( "[data-field-drag-preview]" ) ).toBeVisible();
		await expect( editor.locator( '[data-field-id="category"]' ) ).toHaveCSS( "transition-duration", "0s" );
		await page.mouse.move( end.x, end.y, { steps: 12 } );
		await expect(
			editor.getByRole( "status" ).filter( { hasText: "Category over position 3 of 3." } )
		).toBeVisible();
	};
	await drag();
	await page.keyboard.press( "Escape" );
	await page.mouse.up();
	await expect( editor ).toBeVisible();
	await expect.poll( () => order( editor ) ).toEqual( [ "category", "reimbursable", "notes" ] );
	await drag();
	await page.mouse.up();
	await expect.poll( () => order( editor ) ).toEqual( [ "reimbursable", "notes", "category" ] );
	// dnd-kit briefly suppresses document clicks after a pointer drop.
	await editor.getByRole( "button", { name: "Done", exact: true } ).click( { delay: 75 } );
	await expect(
		page.locator( '[data-table-id="daily"]' ).getByRole( "button", { name: "Edit table", exact: true } )
	).toBeFocused();
} );

test.describe( "touch field sorting", () => {
	test.use( { viewport: { width: 390, height: 1200 }, isMobile: true, hasTouch: true } );
	test( "reorders fields on mobile and keeps mobile record order", async ( { page } ) => {
		const editor  = await openFields( page );
		const handle  = editor.getByRole( "button", { name: "Reorder Category", exact: true } );
		await handle.scrollIntoViewIfNeeded();
		const start   = await center( handle );
		const end     = await center( editor.getByRole( "button", { name: "Reorder Notes", exact: true } ) );
		const session = await page.context().newCDPSession( page );
		const point   = ( y: number ) => ( { x: start.x, y, id: 1, radiusX: 3, radiusY: 3, force: 1 } );
		await session.send( "Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [ point( start.y ) ] } );
		await session.send( "Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [ point( start.y + 12 ) ],
		} );
		await expect( editor.locator( "[data-field-drag-preview]" ) ).toBeVisible();
		await editor.screenshot( { path: "test-results/screenshots/field-sort-touch.png" } );
		for ( let step = 1; step <= 12; step++ ) {
			await session.send( "Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [ point( start.y + ( ( end.y - start.y ) * step ) / 12 ) ],
			} );
		}
		await expect(
			editor.getByRole( "status" ).filter( { hasText: "Category over position 3 of 3." } )
		).toBeVisible();
		await session.send( "Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] } );
		await expect.poll( () => order( editor ) ).toEqual( [ "reimbursable", "notes", "category" ] );
		await editor.getByRole( "button", { name: "Done", exact: true } ).click();
		const fields  = page.locator( '[data-table-id="daily"] article' ).first().locator( "dl > div > dt" );
		await expect( fields ).toHaveText( [ "Reimbursable", "Notes", "Category" ] );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 390 );
		await page.setViewportSize( { width: 320, height: 1000 } );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 320 );
		await session.detach();
	} );
} );
