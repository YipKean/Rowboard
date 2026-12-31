import { expect, test, type Locator, type Page } from "@playwright/test";

test.use( { hasTouch: true, isMobile: true, reducedMotion: "reduce", viewport: { width: 390, height: 660 } } );

// Swipe last so a tap is not consumed by the browser to stop a fling.
async function scrollFromTrigger( page: Page, trigger: Locator, scroller: Locator ) {
	await trigger.evaluate( ( node ) => node.scrollIntoView( { block: "center" } ) );
	const box       = await trigger.boundingBox();
	expect( box ).not.toBeNull();
	const start     = await scroller.evaluate( ( node ) => node.scrollTop );
	const remaining = await scroller.evaluate(
		( node ) => node.scrollHeight - node.clientHeight - node.scrollTop
	);
	const distance  = remaining > 100 ? -100 : 100;
	const y         = box!.y + box!.height / 2;
	expect( y + distance ).toBeGreaterThan( 0 );
	expect( y + distance ).toBeLessThan( 660 );
	const session   = await page.context().newCDPSession( page );
	const point     = ( offset: number ) => ( { x: box!.x + box!.width / 2, y: y + offset, id: 1 } );

	await session.send( "Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [ point( 0 ) ] } );
	try {
		await expect( trigger ).toHaveAttribute( "aria-expanded", "false" );
		for ( let step = 1; step <= 5; step++ ) {
			await session.send( "Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [ point( ( distance * step ) / 5 ) ],
			} );
		}
	} finally {
		await session.send( "Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] } );
		await session.detach();
	}
	await expect
		.poll( async () => Math.abs( ( await scroller.evaluate( ( node ) => node.scrollTop ) ) - start ) )
		.toBeGreaterThan( 24 );
	await expect( trigger ).toHaveAttribute( "aria-expanded", "false" );
}

test( "Add opens on a tap and stays closed during a swipe", async ( { page } ) => {
	await page.goto( "/" );
	const trigger = page.getByRole( "button", { name: "Add", exact: true } );
	await trigger.tap();
	await expect( page.getByRole( "menuitem", { name: "Summary card", exact: true } ) ).toBeVisible();
	const menu    = await page.getByRole( "menu" ).boundingBox();
	expect( menu ).not.toBeNull();
	await page.touchscreen.tap( 4, menu!.y + menu!.height / 2 );
	await expect( trigger ).toHaveAttribute( "aria-expanded", "false" );
	await trigger.press( "Enter" );
	await expect( trigger ).toHaveAttribute( "aria-expanded", "true" );
	await page.keyboard.press( "Escape" );
	await expect( trigger ).toHaveAttribute( "aria-expanded", "false" );
	await expect( trigger ).toBeFocused();
	await scrollFromTrigger( page, trigger, page.locator( "html" ) );
} );

test( "Time zone opens on a tap and stays closed during a swipe", async ( { page } ) => {
	await page.goto( "/" );
	await page.getByRole( "button", { name: "Menu", exact: true } ).tap();
	await page.getByRole( "button", { name: "Workspace settings", exact: true } ).tap();
	const settings = page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
	await expect( settings ).toHaveCSS( "transform", "none" );
	const trigger  = settings.getByRole( "button", { name: "Time zone", exact: true } );
	await trigger.tap();
	await expect( page.getByRole( "listbox", { name: "Time zone", exact: true } ) ).toBeVisible();
	await page.keyboard.press( "Escape" );
	await expect( trigger ).toHaveAttribute( "aria-expanded", "false" );
	await expect( trigger ).toBeFocused();
	await scrollFromTrigger( page, trigger, settings.locator( "[data-modal-body]" ) );
} );
