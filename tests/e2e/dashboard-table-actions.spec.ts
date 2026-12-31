import { expect, test, type Locator } from "@playwright/test";

/** The box once it has stopped moving, so a transition has finished. */
async function settled( target: Locator ) {
	let last = "";
	await expect
		.poll(
			async () => {
				const now  = JSON.stringify( await target.boundingBox() );
				const same = now === last;
				last       = now;
				return same;
			},
			{ intervals: [ 150 ] }
		)
		.toBe( true );
	return ( await target.boundingBox() )!;
}

for ( const width of [ 320, 390, 1280 ] ) {
	test( `the table actions keep Undo and Edit still while Add field opens at ${ width }px`, async ( {
		page,
	} ) => {
		await page.setViewportSize( { width, height: 850 } );
		await page.goto( "/" );
		// The default view has two half-width tables, then a full-width one.
		const cards = page.locator( "section[data-dataset-id]" );
		await expect( cards ).toHaveCount( 3 );

		for ( const card of [ cards.nth( 1 ), cards.nth( 2 ) ] ) {
			await card.scrollIntoViewIfNeeded();
			const add    = card.getByRole( "button", { name: "Add field", exact: true } );
			const edit   = card.getByRole( "button", { name: "Edit table", exact: true } );
			const undo   = card.getByRole( "button", { name: "Undo last data edit", exact: true } );
			await expect( undo ).toHaveText( "Undo" );
			await expect( undo ).toBeDisabled();
			await expect( add ).toBeEnabled();
			await page.mouse.move( 0, 0 );
			const closed = { add: await settled( add ), edit: await settled( edit ), undo: await settled( undo ) };
			expect( closed.undo.height ).toBeGreaterThanOrEqual( 44 );
			await undo.hover( { force: true } );
			expect( await settled( undo ) ).toEqual( closed.undo );

			// The pointer, then the keyboard, opens Add field's label.
			for ( const open of [
				() => add.hover(),
				async () => {
					await page.mouse.move( 0, 0 );
					await edit.focus();
					await page.keyboard.press( "Shift+Tab" );
					await expect( add ).toBeFocused();
				},
			] ) {
				await open();
				const opened = await settled( add );
				expect( opened.width ).toBeGreaterThan( closed.add.width + 30 );
				expect( await settled( edit ) ).toEqual( closed.edit );
				expect( await settled( undo ) ).toEqual( closed.undo );
				expect( opened.x + opened.width ).toBeLessThanOrEqual( closed.edit.x );
				const frame  = ( await card.boundingBox() )!;
				expect( opened.x ).toBeGreaterThanOrEqual( frame.x );
				expect( closed.undo.x + closed.undo.width ).toBeLessThanOrEqual( frame.x + frame.width );
			}
			await add.blur();
		}
		expect( await page.evaluate( () => document.documentElement.scrollWidth ) ).toBeLessThanOrEqual( width );
	} );
}

test( "Undo does not change size when it is enabled, hovered or focused", async ( { page } ) => {
	await page.setViewportSize( { width: 1280, height: 850 } );
	await page.goto( "/" );
	const card = page.locator( "section[data-dataset-id]" ).nth( 1 );
	const undo = card.getByRole( "button", { name: "Undo last data edit", exact: true } );
	await expect( undo ).toBeDisabled();
	const off  = await settled( undo );

	await card.getByRole( "button", { name: "Add field", exact: true } ).click();
	const dialog  = page.getByRole( "dialog" );
	await dialog.getByLabel( "Field name", { exact: true } ).fill( "Checked by" );
	await dialog.getByRole( "button", { name: /^(Add|Save) field$/ } ).click();
	await expect( dialog ).toBeHidden();
	await expect( undo ).toBeEnabled();
	await card.scrollIntoViewIfNeeded();
	await page.mouse.move( 0, 0 );
	const enabled = await settled( undo );
	expect( [ enabled.width, enabled.height ] ).toEqual( [ off.width, off.height ] );
	await undo.hover();
	expect( await settled( undo ) ).toEqual( enabled );
	await undo.focus();
	expect( await settled( undo ) ).toEqual( enabled );
	await undo.click();
	await expect( undo ).toBeDisabled();
} );
