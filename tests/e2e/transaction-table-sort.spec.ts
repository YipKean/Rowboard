import { test, expect, type Page, type Locator } from "@playwright/test";
import {
	createDefaultState,
	restoreState,
	STORAGE_KEY,
} from "../../src/app/prototypes/transaction-review/model";

async function seedTables( page: Page, fullWidth = false ) {
	const state                             = createDefaultState();
	state.viewLayouts.daily.items[ 0 ].span = "half";
	state.viewLayouts.daily.items.push( {
		kind: "table",
		id: "table-second",
		title: "Comparison",
		span: "half",
	} );
	state.visibility[ "table-second" ]      = [ "notes" ];
	state.preFilters[ "table-second" ]      = structuredClone( state.preFilters.daily );
	if ( fullWidth ) {
		state.viewLayouts.daily.items.push( {
			kind: "table",
			id: "table-full",
			title: "Full table",
			span: "full",
		} );
		state.visibility[ "table-full" ] = [];
		state.preFilters[ "table-full" ] = [];
	}
	await page.addInitScript(
		( { key, state } ) => {
			if ( !localStorage.getItem( key ) ) {
				localStorage.setItem( key, JSON.stringify( state ) );
			}
		},
		{ key: STORAGE_KEY, state }
	);
	await page.goto( "/prototypes/transaction-review" );
	await expect( page.getByRole( "main" ) ).toHaveAttribute( "aria-busy", "false" );
}

async function tableOrder( page: Page ) {
	return page
		.locator( "[data-table-id]" )
		.evaluateAll( ( panels ) => panels.map( ( panel ) => panel.getAttribute( "data-table-id" ) ) );
}

async function centerOf( locator: Locator ) {
	const box = await locator.boundingBox();
	if ( !box ) {
		throw new Error( "Missing drag handle" );
	}
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test( "keyboard table sorting preserves local controls and saves order; the original table can be removed while another item remains", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1440, height: 1100 } );
	await seedTables( page, true );
	const original   = page.locator( '[data-table-id="daily"]' );
	const notes      = original.getByLabel( "Notes for Shell Jalan Ampang", { exact: true } ).first();
	await notes.fill( "Keep this annotation" );
	const handle     = page.getByRole( "button", { name: "Reorder Transactions to review", exact: true } );
	await handle.focus();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
	// The keyboard sensor installs its listener on the next timer turn.
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowRight" );
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Transactions to review over position 2 of 3." } )
	).toBeVisible();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toHaveCount( 0 );
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second", "daily", "table-full" ] );
	await expect( handle ).toBeFocused();
	await expect( notes ).toHaveValue( "Keep this annotation" );
	await original.getByRole( "tab", { name: /^Needs review/ } ).click();
	await handle.focus();
	await page.keyboard.press( "Enter" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowLeft" );
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Transactions to review over position 1 of 3." } )
	).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toHaveCount( 0 );
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second", "daily", "table-full" ] );
	await expect( original.getByRole( "tab", { name: /^Needs review/ } ) ).toHaveAttribute(
		"aria-selected",
		"true"
	);
	await expect( handle ).toBeFocused();
	await original.getByRole( "button", { name: "Edit table", exact: true } ).click();
	const editor     = page.getByRole( "dialog", { name: "Edit table", exact: true } );
	await expect( editor.getByRole( "button", { name: "Remove table", exact: true } ) ).toBeVisible();
	await expect( editor.getByRole( "button", { name: /^(Move earlier|Move later)$/ } ) ).toHaveCount( 0 );
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	await page.reload();
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second", "daily", "table-full" ] );
	await expect( notes ).toHaveValue( "Keep this annotation" );
	const raw        = await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY );
	const restored   = restoreState( raw );
	expect( restored.viewLayouts.daily.items.map( ( item ) => item.span ) ).toEqual( [ "half", "half", "full" ] );
	expect( restored.viewLayouts.monthly.items.map( ( item ) => item.id ) ).toEqual( [ "monthly" ] );
	await page
		.locator( '[data-table-id="table-second"]' )
		.getByRole( "button", { name: "Edit table", exact: true } )
		.click();
	await expect( editor.getByRole( "button", { name: "Remove table", exact: true } ) ).toBeVisible();
	await editor.getByRole( "button", { name: "Done", exact: true } ).click();
	const fullHandle = page.getByRole( "button", { name: "Reorder Full table", exact: true } );
	await fullHandle.focus();
	await page.keyboard.press( "Space" );
	await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
	await page.evaluate( () => new Promise<void>( ( resolve ) => setTimeout( resolve, 0 ) ) );
	await page.keyboard.press( "ArrowUp" );
	await expect(
		page.getByRole( "status" ).filter( { hasText: "Full table over position 1 of 3." } )
	).toBeVisible();
	await page.keyboard.press( "Space" );
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-full", "table-second", "daily" ] );
	const fullBox    = await page.locator( '[data-table-id="table-full"]' ).boundingBox();
	const halfBox    = await original.boundingBox();
	if ( !fullBox || !halfBox ) {
		throw new Error( "Missing reordered table geometry" );
	}
	expect( fullBox.width ).toBeGreaterThan( halfBox.width * 1.9 );
	await expect( page.locator( '[data-table-id="table-full"]' ) ).toHaveCSS( "transform", "none" );
	await expect( fullHandle ).toBeFocused();
	await expect( fullHandle ).toBeInViewport();
	await page.evaluate( () => window.scrollTo( 0, 0 ) );
	await page.screenshot( { path: "test-results/screenshots/table-sort-desktop.png" } );
} );

test( "removing the original table keeps the view usable and the last remaining table cannot be removed", async ( {
	page,
} ) => {
	page.on( "dialog", ( dialog ) => dialog.accept() );
	await page.setViewportSize( { width: 1440, height: 1100 } );
	await seedTables( page );
	const removeFrom = async ( id: string ) => {
		await page
			.locator( `[data-table-id="${ id }"]` )
			.getByRole( "button", { name: "Edit table", exact: true } )
			.click();
		const editor = page.getByRole( "dialog", { name: "Edit table", exact: true } );
		const remove = editor.getByRole( "button", { name: "Remove table", exact: true } );
		return { editor, remove };
	};
	const original   = await removeFrom( "daily" );
	await expect( original.remove ).toBeVisible();
	await original.remove.click();
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second" ] );
	await expect( page.getByRole( "button", { name: "Add table", exact: true } ) ).toBeFocused();

	const last = await removeFrom( "table-second" );
	await expect( last.remove ).toHaveCount( 0 );
	await last.editor.getByRole( "button", { name: "Done", exact: true } ).click();

	await page.getByRole( "button", { name: "Add table", exact: true } ).click();
	await expect.poll( async () => ( await tableOrder( page ) ).length ).toBe( 2 );
	const stored = restoreState( await page.evaluate( ( key ) => localStorage.getItem( key )!, STORAGE_KEY ) );
	expect( stored.viewLayouts.daily.items.map( ( item ) => item.id ) ).not.toContain( "daily" );
	expect( stored.visibility.daily ).toBeUndefined();
	await page.reload();
	await expect.poll( async () => ( await tableOrder( page ) ).length ).toBe( 2 );
} );

test( "pointer table sorting uses only its handle and supports cancellation and reduced motion", async ( {
	page,
} ) => {
	await page.setViewportSize( { width: 1440, height: 1100 } );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await seedTables( page );
	const handle      = page.getByRole( "button", { name: "Reorder Transactions to review", exact: true } );
	const target      = page.getByRole( "button", { name: "Reorder Comparison", exact: true } );
	const source      = await centerOf( handle );
	const destination = await centerOf( target );
	const startDrag   = async () => {
		await page.mouse.move( source.x, source.y );
		await page.mouse.down();
		await page.mouse.move( source.x + 10, source.y, { steps: 3 } );
		await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
		await expect( page.locator( '[data-table-id="daily"]' ) ).toHaveCSS( "transition-duration", "0s" );
		await page.mouse.move( destination.x, destination.y, { steps: 12 } );
	};
	await startDrag();
	await page.keyboard.press( "Escape" );
	await page.mouse.up();
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "daily", "table-second" ] );
	await startDrag();
	await page.mouse.up();
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second", "daily" ] );
	await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 1440 );
	await page.reload();
	await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second", "daily" ] );
} );

test.describe( "touch table sorting", () => {
	test.use( { viewport: { width: 390, height: 1200 }, isMobile: true, hasTouch: true } );
	test( "reorders stacked tables with a touch handle", async ( { page } ) => {
		await seedTables( page );
		await page
			.locator( '[data-table-id="daily"]' )
			.getByRole( "tab", { name: /^Suggested/ } )
			.click();
		const second      = page.locator( '[data-table-id="table-second"]' );
		await second.getByRole( "tab", { name: /^Suggested/ } ).click();
		const handle      = page.getByRole( "button", { name: "Reorder Transactions to review", exact: true } );
		await handle.evaluate( ( element ) => element.scrollIntoView( { block: "start" } ) );
		await page.evaluate( () => window.scrollBy( 0, -80 ) );
		const source      = await centerOf( handle );
		const session     = await page.context().newCDPSession( page );
		const point       = ( x: number, y: number ) => ( { x, y, id: 1, radiusX: 3, radiusY: 3, force: 1 } );
		await session.send( "Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [ point( source.x, source.y ) ],
		} );
		await session.send( "Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [ point( source.x, source.y - 12 ) ],
		} );
		await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
		await page.screenshot( { path: "test-results/screenshots/table-sort-touch.png" } );
		await session.send( "Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] } );
		await expect( page.locator( "[data-table-drag-preview]" ) ).toHaveCount( 0 );
		await expect.poll( () => tableOrder( page ) ).toEqual( [ "daily", "table-second" ] );
		const nextSource  = await centerOf( handle );
		const destination = await centerOf(
			page.getByRole( "button", { name: "Reorder Comparison", exact: true } )
		);
		expect( destination.y ).toBeLessThan( 1200 );
		await session.send( "Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [ point( nextSource.x, nextSource.y ) ],
		} );
		await session.send( "Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [ point( nextSource.x, nextSource.y + 12 ) ],
		} );
		await expect( page.locator( "[data-table-drag-preview]" ) ).toBeVisible();
		for ( let step = 1; step <= 12; step++ ) {
			await session.send( "Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [
					point(
						nextSource.x + ( ( destination.x - nextSource.x ) * step ) / 12,
						nextSource.y + ( ( destination.y - nextSource.y ) * step ) / 12
					),
				],
			} );
		}
		await expect(
			page.getByRole( "status" ).filter( { hasText: "Transactions to review over position 2 of 2." } )
		).toBeVisible();
		await session.send( "Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] } );
		await expect.poll( () => tableOrder( page ) ).toEqual( [ "table-second", "daily" ] );
		await expect( page.locator( "html" ) ).toHaveJSProperty( "scrollWidth", 390 );
		await session.detach();
	} );
} );
