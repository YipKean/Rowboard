import { expect, test } from "@playwright/test";

test.beforeEach( async ( { page } ) => {
	await page.setViewportSize( { width: 390, height: 844 } );
	await page.goto( "/" );
	await expect( page.locator( "section[data-dataset-id]" ) ).toHaveCount( 3 );
} );

test( "a closing dialog keeps the page locked until it leaves, then returns focus", async ( { page } ) => {
	const card   = page.locator( "section[data-dataset-id]" ).nth( 1 );
	const opener = card.getByRole( "button", { name: "Edit table", exact: true } );
	await opener.click();
	const dialog = page.getByRole( "dialog", { name: "Edit table" } );
	await expect( dialog ).toBeVisible();
	// The exit is too short to catch from here, so the page records what it looked like.
	await page.evaluate( () => {
		const element = document.querySelector( "dialog[data-modal]" )!;
		new MutationObserver( () => {
			const animations                      = element.getAnimations().length;
			document.documentElement.dataset.exit = `${ document.body.style.overflow } ${ animations > 0 }`;
		} ).observe( element, { attributeFilter: [ "data-closing" ] } );
	} );
	await dialog.getByRole( "button", { name: "Done", exact: true } ).click();
	await expect( page.locator( "dialog[data-modal]" ) ).toHaveCount( 0 );
	await expect( page.locator( "html" ) ).toHaveAttribute( "data-exit", "hidden true" );
	expect( await page.evaluate( () => document.body.style.overflow ) ).toBe( "" );
	await expect( opener ).toBeFocused();
} );

test( "the Menu button stays on screen while the page scrolls", async ( { page } ) => {
	const menu = page.getByRole( "button", { name: "Menu", exact: true } );
	await page.evaluate( () => window.scrollTo( 0, 1200 ) );
	await expect.poll( () => page.evaluate( () => window.scrollY ) ).toBeGreaterThan( 1000 );
	await expect( menu ).toBeInViewport( { ratio: 1 } );
	await menu.click();
	await expect( page.getByRole( "dialog", { name: "Workspace menu" } ) ).toBeVisible();
} );

for ( const reducedMotion of [ "no-preference", "reduce" ] as const ) {
	test( `record details leave the page once closed (motion: ${ reducedMotion })`, async ( { page } ) => {
		await page.emulateMedia( { reducedMotion } );
		const record = page.locator( "section[data-dataset-id]" ).nth( 1 ).getByRole( "listitem" ).first();
		await record.getByRole( "button", { name: "Show details" } ).click();
		await expect( record.getByText( "field-note-001" ) ).toBeVisible();
		await record.getByRole( "button", { name: "Hide details" } ).click();
		await expect( record.getByText( "field-note-001" ) ).toHaveCount( 0 );
	} );
}

for ( const reducedMotion of [ "no-preference", "reduce" ] as const ) {
	test( `the compact view list keeps its place under a drag (motion: ${ reducedMotion })`, async ( {
		page,
	} ) => {
		await page.emulateMedia( { reducedMotion } );
		await page.getByRole( "button", { name: "Save view", exact: true } ).click();
		const key      = "general-data-dashboard.view-config.v1";
		await expect.poll( () => page.evaluate( ( name ) => localStorage.getItem( name ), key ) ).toBeTruthy();
		await page.evaluate( ( name ) => {
			const config    = JSON.parse( localStorage.getItem( name )! );
			const [ first ] = config.views;
			config.views    = Array.from( { length: 24 }, ( _, index ) =>
				index ? { ...first, id: `view-${ index }`, name: `View ${ index }` } : first
			);
			localStorage.setItem( name, JSON.stringify( config ) );
		}, key );
		await page.reload();
		await page.getByRole( "navigation", { name: "Saved views" } ).getByRole( "button" ).first().click();
		const picker   = page.getByRole( "dialog", { name: "Choose a view" } );
		const collapse = picker.getByRole( "button", { name: "Collapse view picker" } );
		const expand   = picker.getByRole( "button", { name: "Expand view picker" } );
		const last     = picker.getByRole( "button", { name: /^View 23\s/ } );
		const settled  = () =>
			page.evaluate( () =>
				Promise.allSettled( document.getAnimations().map( ( animation ) => animation.finished ) ).then(
					() => {}
				)
			);
		// Where the last view sits below the handle, so the sheet's own travel does not count.
		const place    = async () => {
			const [ handle, row ] = await Promise.all( [
				picker
					.getByRole( "button", { name: / view picker$/ } )
					.first()
					.boundingBox(),
				last.boundingBox(),
			] );
			return row!.y - handle!.y;
		};
		await collapse.press( "ArrowDown" );
		await expect( expand ).toBeVisible();
		await settled();
		await last.scrollIntoViewIfNeeded();
		await last.evaluate( ( element ) => {
			const list     = element.closest( "section" )!.parentElement!;
			list.scrollTop = list.scrollHeight;
		} );
		await expect( last ).toBeInViewport( { ratio: 1 } );
		const rest     = await place();

		const box = ( await expand.boundingBox() )!;
		const x   = box.x + box.width / 2;
		const y   = box.y + box.height / 2;
		await page.mouse.move( x, y );
		await page.mouse.down();
		expect( await place() ).toBeCloseTo( rest, 0 );
		for ( const offset of [ 12, 40, -60, 12 ] ) {
			await page.mouse.move( x, y + offset );
			expect( await place() ).toBeCloseTo( rest, 0 );
		}
		await page.mouse.up();
		await settled();
		await expect( expand ).toBeVisible();
		expect( await place() ).toBeCloseTo( rest, 0 );

		await page.mouse.move( x, y );
		await page.mouse.down();
		await page.mouse.move( x, y + 30 );
		await expand.dispatchEvent( "pointercancel", { pointerId: 1, isPrimary: true, bubbles: true } );
		await page.mouse.up();
		await settled();
		expect( await place() ).toBeCloseTo( rest, 0 );
		await expect( last ).toBeInViewport( { ratio: 1 } );

		// Expanding ends with the last view at the end of the taller list, not above a gap.
		await expand.press( "ArrowUp" );
		await expect( collapse ).toBeVisible();
		await settled();
		await expect( last ).toBeInViewport( { ratio: 1 } );
		const bottom = ( await last.boundingBox() )!;
		expect( 844 - bottom.y - bottom.height ).toBeLessThan( 60 );

		const top = ( await collapse.boundingBox() )!;
		await page.mouse.move( x, top.y + top.height / 2 );
		await page.mouse.down();
		await page.mouse.move( x, top.y + 700, { steps: 4 } );
		await page.mouse.up();
		await expect( picker ).toHaveCount( 0 );
	} );
}
