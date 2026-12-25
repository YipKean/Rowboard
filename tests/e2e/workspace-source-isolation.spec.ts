import { expect, test, type Locator, type Page } from "@playwright/test";
import { build } from "esbuild";
import { dialogsClosed } from "../support/dialogs";

let assets: Map<string, Uint8Array>;

test.beforeAll( async () => {
	const bundle = await build( {
		entryPoints: [ "tests/support/workspaceFixture.tsx" ],
		outfile: "workspace.js",
		bundle: true,
		write: false,
		jsx: "automatic",
		define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' },
	} );
	assets       = new Map( bundle.outputFiles.map( ( file ) => [ file.path.split( /[\\/]/ ).pop()!, file.contents ] ) );
} );

test.beforeEach( async ( { page } ) => {
	await page.route( "**/__workspace-fixture/**", async ( route ) => {
		const name  = new URL( route.request().url() ).pathname.split( "/" ).pop()!;
		if ( name === "index.html" ) {
			await route.fulfill( {
				contentType: "text/html",
				body: '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="./workspace.css"><div id="workspace"></div><script src="./workspace.js" defer></script></html>',
			} );
			return;
		}
		const asset = assets.get( name );
		if ( !asset ) {
			await route.abort();
			return;
		}
		await route.fulfill( {
			contentType: name.endsWith( ".css" ) ? "text/css" : "text/javascript",
			body: Buffer.from( asset ),
		} );
	} );
} );

async function connect( page: Page, table: Locator, token: string ) {
	await table.getByRole( "button", { name: "Connect live source" } ).click();
	const dialog = page.getByRole( "dialog", { name: "Live connection" } );
	await dialog.getByLabel( "Live source token" ).fill( token );
	await dialog.getByRole( "button", { name: "Connect source", exact: true } ).click();
}

test( "credentials and failures stay scoped to one source in the workspace", async ( { page } ) => {
	await page.goto( "/__workspace-fixture/index.html" );
	const table       = ( name: string ) => page.getByRole( "region", { name, exact: true } );
	const alpha       = table( "Alpha notes" );
	const audit       = table( "Alpha audit" );
	const beta        = table( "Beta notes" );
	const publicNotes = table( "Public notes" );
	const row         = ( region: Locator ) => region.getByRole( "row", { name: /North loop inspection/ } ).first();
	const locked      = ( region: Locator ) => region.getByText( "Connect this source to view records." );

	await expect( row( publicNotes ) ).toBeVisible();
	await expect( locked( alpha ) ).toBeVisible();
	await expect( locked( audit ) ).toBeVisible();
	await expect( locked( beta ) ).toBeVisible();

	await connect( page, audit, "token-beta" );
	await expect( page.getByText( /Alpha receiver rejected this token/ ) ).toBeVisible();
	await expect( locked( alpha ) ).toBeVisible();
	await expect( locked( audit ) ).toBeVisible();
	await expect( locked( beta ) ).toBeVisible();
	await expect( row( publicNotes ) ).toBeVisible();

	await connect( page, alpha, "token-alpha" );
	await expect( row( alpha ) ).toBeVisible();
	await expect( row( audit ) ).toBeVisible();
	await expect( locked( beta ) ).toBeVisible();
	await expect( page.getByText( /Alpha receiver rejected this token/ ) ).toHaveCount( 0 );
	const alphaDetail = row( alpha ).getByRole( "button", { name: /Show details/ } );
	await alphaDetail.click();
	await expect( row( audit ).getByRole( "button", { name: /Show details/ } ) ).toHaveAttribute(
		"aria-expanded",
		"false"
	);
	await row( alpha )
		.getByRole( "button", { name: /Hide details/ } )
		.click();
	await alpha.getByRole( "button", { name: "Add field", exact: true } ).click();
	const editor      = page.getByRole( "dialog", { name: "Add field" } );
	await editor.getByLabel( "Field name" ).fill( "Alpha note" );
	await editor.getByRole( "button", { name: "Add field", exact: true } ).click();
	const note        = row( alpha ).getByRole( "textbox", { name: /^Alpha note for / } );
	await dialogsClosed( page );
	await note.fill( "Checked on site" );
	await note.press( "Tab" );
	await expect( row( audit ).getByRole( "textbox", { name: /^Alpha note for / } ) ).toHaveCount( 0 );
	await connect( page, beta, "token-beta" );
	await row( beta )
		.getByRole( "button", { name: /Show details/ } )
		.click();
	const betaDetail  = beta
		.getByText( "Three access points checked; all labels are readable.", { exact: true } )
		.filter( { visible: true } );
	await expect( betaDetail ).toBeVisible();
	await expect( note ).toHaveValue( "Checked on site" );
	await expect( row( audit ) ).toBeVisible();
	await page.getByRole( "button", { name: "Save view", exact: true } ).click();
	await expect( page.getByText( "Saved this view in this browser." ) ).toBeVisible();
	expect( await page.evaluate( () => JSON.stringify( { ...localStorage, ...sessionStorage } ) ) ).not.toMatch(
		/token-(alpha|beta)/
	);
	await page.reload();
	await expect( locked( alpha ) ).toBeVisible();
	await expect( locked( audit ) ).toBeVisible();
	await expect( locked( beta ) ).toBeVisible();
	await expect( row( publicNotes ) ).toBeVisible();
	await connect( page, alpha, "token-alpha" );
	await expect( note ).toHaveValue( "Checked on site" );
	await expect( row( audit ).getByRole( "textbox", { name: /^Alpha note for / } ) ).toHaveCount( 0 );
} );

test( "expanded workspace messages fit a narrow dialog and preserve focus", async ( { page } ) => {
	await page.setViewportSize( { width: 320, height: 700 } );
	await page.emulateMedia( { reducedMotion: "reduce" } );
	await page.goto( "/__workspace-fixture/index.html?pseudo" );
	const publicNotes = page.getByRole( "region", { name: "Public notes", exact: true } );
	await expect( publicNotes.getByRole( "status" ) ).toHaveText( /［1 record shown · 10 rows visible ·+］/ );
	const opener      = page
		.getByRole( "region", { name: "Alpha notes", exact: true } )
		.getByRole( "button", { name: /Connect live source/ } );
	await opener.click();
	const dialog      = page.getByRole( "dialog", { name: /［Live connection ·+］/ } );
	await expect( dialog ).toBeVisible();
	await expect( dialog.getByRole( "button", { name: /［Close ［live connection ·+］ ·+］/ } ) ).toBeVisible();
	await expect( dialog.getByRole( "button", { name: /Source.*Alpha receiver/ } ) ).toBeVisible();
	await expect( dialog.getByLabel( /［Live source token ·+］/ ) ).toBeVisible();
	await expect( dialog.getByRole( "button", { name: /［Connect source ·+］/ } ) ).toBeVisible();
	expect( await dialog.evaluate( ( element ) => element.scrollWidth <= element.clientWidth ) ).toBe( true );
	await page.keyboard.press( "Escape" );
	await expect( dialog ).toHaveCount( 0 );
	await expect( opener ).toBeFocused();

	await page.setViewportSize( { width: 390, height: 750 } );
	const addField    = publicNotes.getByRole( "button", { name: /［Add field ·+］/ } );
	await addField.click();
	const fieldDialog = page.getByRole( "dialog", { name: /［Add field ·+］/ } );
	const fieldName   = fieldDialog.getByLabel( /［Field name ·+］/ );
	await expect( fieldName ).toBeFocused();
	await fieldDialog.getByRole( "button", { name: /［Add field ·+］/ } ).click();
	await expect( fieldDialog.getByRole( "alert" ) ).toHaveText( /［Enter a field name\. ·+］/ );
	await expect( fieldName ).toBeFocused();
	expect( await fieldDialog.evaluate( ( element ) => element.scrollWidth <= element.clientWidth ) ).toBe( true );
	await page.keyboard.press( "Escape" );
	await expect( addField ).toBeFocused();
} );
