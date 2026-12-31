import { expect, test, type Browser, type Page } from "@playwright/test";
import { restoreAccounts, type TestRole } from "../support/accounts";
import { serverOrigin as origin, serverViewsDir, signInAs } from "../support/serverViews";
import { MIN_TARGET } from "../support/targetSize";

async function openAs( browser: Browser, role?: TestRole, path = "/accounts" ) {
	const context = await browser.newContext( { baseURL: origin } );
	if ( role ) {
		await signInAs( context.request, role );
	}
	const page    = await context.newPage();
	await page.goto( path );
	return { context, page };
}

function members( page: Page ) {
	return page.getByRole( "region", { name: "Members", exact: true } );
}

function member( page: Page, username: string ) {
	return members( page )
		.getByRole( "listitem" )
		.filter( { has: page.getByText( username, { exact: true } ) } );
}

async function sessionRole( page: Page ) {
	const body = await ( await page.request.get( "/api/session" ) ).json();
	return body.user?.role ?? null;
}

test.afterEach( async () => {
	await restoreAccounts( serverViewsDir );
} );

test( "the owner opens Accounts from the sidebar and adds an editor who can sign in at once", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "owner", "/" );
	await page.getByRole( "link", { name: "Accounts", exact: true } ).click();
	await expect( page ).toHaveURL( `${ origin }/accounts` );
	await expect( page.getByRole( "heading", { level: 1, name: "Accounts" } ) ).toBeVisible();
	await expect( member( page, "owner1" ) ).toContainText( "Owner, you" );
	await expect( member( page, "owner1" ).getByRole( "button" ) ).toHaveCount( 0 );
	await expect( member( page, "editor1" ) ).toContainText( "Editor" );
	await expect( member( page, "viewer1" ) ).toContainText( "Viewer" );

	await expect( page.getByLabel( "Role" ) ).toHaveValue( "viewer" );
	await page.getByLabel( "Username" ).fill( " Editor2 " );
	await page.getByLabel( "Password" ).fill( "password5678" );
	await page.getByLabel( "Role" ).selectOption( "editor" );
	await page.getByRole( "button", { name: "Add account", exact: true } ).click();
	await expect( members( page ).getByRole( "status" ) ).toHaveText( "Added editor2 as an editor." );
	await expect( member( page, "editor2" ) ).toContainText( "Editor" );
	await expect( page.getByLabel( "Username" ) ).toBeFocused();
	await expect( page.getByLabel( "Username" ) ).toHaveValue( "" );
	await expect( page.getByLabel( "Password" ) ).toHaveValue( "" );

	const other    = await browser.newContext( { baseURL: origin } );
	const signedIn = await other.request.post( "/api/session", {
		data: { username: "editor2", password: "password5678" },
	} );
	expect( signedIn.status() ).toBe( 200 );
	await other.close();
	await context.close();
} );

test( "the add form refuses a taken name and a short password with their own messages", async ( {
	browser,
} ) => {
	const { context, page } = await openAs( browser, "owner" );
	const alert             = page.getByRole( "region", { name: "Add an account" } ).getByRole( "alert" );
	await page.getByLabel( "Username" ).fill( "editor1" );
	await page.getByLabel( "Password" ).fill( "password5678" );
	await page.getByRole( "button", { name: "Add account", exact: true } ).click();
	await expect( alert ).toHaveText( "That username is taken." );
	await expect( page.getByLabel( "Username" ) ).toBeFocused();
	await expect( page.getByLabel( "Username" ) ).toHaveAttribute( "aria-describedby", /\s/ );

	await page.getByLabel( "Username" ).fill( "viewer2" );
	await page.getByLabel( "Password" ).fill( "short-pw" );
	await page.getByRole( "button", { name: "Add account", exact: true } ).click();
	await expect( alert ).toHaveText( "The password must be 10 to 1,024 characters." );
	await expect( page.getByLabel( "Password" ) ).toBeFocused();
	await expect( member( page, "viewer2" ) ).toHaveCount( 0 );
	await context.close();
} );

test( "a role switch, a password reset and a removal reach the account at once", async ( { browser } ) => {
	const { context, page } = await openAs( browser, "owner" );
	const editor            = await openAs( browser, "editor", "/" );
	const viewer            = await openAs( browser, "viewer", "/" );
	const status            = members( page ).getByRole( "status" );

	await member( page, "editor1" ).getByRole( "button", { name: "Make viewer" } ).click();
	await expect( status ).toHaveText( "editor1 is now a viewer." );
	await expect( member( page, "editor1" ).getByRole( "button", { name: "Make editor" } ) ).toBeFocused();
	expect( await sessionRole( editor.page ) ).toBe( "viewer" );

	const reset       = member( page, "editor1" ).getByRole( "button", { name: "Reset password" } );
	await reset.click();
	await expect( reset ).toHaveAttribute( "aria-expanded", "true" );
	const newPassword = page.getByLabel( "New password for editor1" );
	await expect( newPassword ).toBeFocused();
	await page.keyboard.press( "Escape" );
	await expect( newPassword ).toHaveCount( 0 );
	await expect( reset ).toBeFocused();

	await reset.click();
	await newPassword.fill( "short-pw" );
	await page.getByRole( "button", { name: "Save password" } ).click();
	await expect( members( page ).getByRole( "alert" ) ).toHaveText( "The password must be 10 to 1,024 characters." );
	await expect( newPassword ).toHaveAttribute( "aria-describedby", /\s/ );
	await newPassword.fill( "password9999" );
	await page.getByRole( "button", { name: "Save password" } ).click();
	await expect( status ).toHaveText( "Password reset for editor1. Their sessions have ended." );
	await expect( newPassword ).toHaveCount( 0 );
	await expect( reset ).toBeFocused();
	expect( await sessionRole( editor.page ) ).toBeNull();

	await member( page, "viewer1" ).getByRole( "button", { name: "Remove" } ).click();
	await expect( members( page ) ).toContainText(
		"Remove viewer1? They are signed out at once, and the account cannot be restored."
	);
	const confirm = page.getByRole( "button", { name: "Remove account" } );
	await expect( confirm ).toBeFocused();
	await confirm.click();
	await expect( status ).toHaveText( "Removed viewer1." );
	await expect( member( page, "viewer1" ) ).toHaveCount( 0 );
	await expect( members( page ).getByRole( "heading", { name: "Members" } ) ).toBeFocused();
	expect( await sessionRole( viewer.page ) ).toBeNull();

	await Promise.all( [ context.close(), editor.context.close(), viewer.context.close() ] );
} );

test( "pending account writes protect the next edit and restore focus", async ( { browser } ) => {
	const { context, page } = await openAs( browser, "owner" );
	const username          = page.getByLabel( "Username", { exact: true } );
	const password          = page.getByLabel( "Password", { exact: true } );
	const editor            = member( page, "editor1" );
	const viewer            = member( page, "viewer1" );
	const reset             = editor.getByRole( "button", { name: "Reset password" } );
	const remove            = viewer.getByRole( "button", { name: "Remove", exact: true } );
	await expect( reset ).toBeVisible();
	for ( const method of [ "POST", "PATCH", "DELETE" ] ) {
		let release!: () => void;
		const wait = new Promise<void>( ( resolve ) => {
			release = resolve;
		} );
		await page.route( "**/api/accounts**", async ( route ) => {
			if ( route.request().method() === method ) {
				await wait;
			}
			await route.continue();
		} );
		if ( method === "POST" ) {
			await username.fill( "member3" );
			await password.fill( "password1234" );
			await page.getByRole( "button", { name: "Add account" } ).click();
		} else if ( method === "PATCH" ) {
			await reset.click();
			await page.getByLabel( "New password for editor1" ).fill( "password5678" );
			await page.getByRole( "button", { name: "Save password" } ).click();
		} else {
			await remove.click();
			await page.getByRole( "button", { name: "Remove account" } ).click();
		}
		try {
			await expect( username ).toBeDisabled();
			await expect( password ).toBeDisabled();
			await expect( page.getByRole( "combobox" ) ).toBeDisabled();
			await expect( reset ).toBeDisabled();
			await expect( remove ).toBeDisabled();
		} finally {
			release();
		}
		await expect( username ).toBeEnabled();
		await page.unroute( "**/api/accounts**" );
		if ( method === "POST" ) {
			await expect( username ).toBeFocused();
		} else if ( method === "PATCH" ) {
			await expect( reset ).toBeFocused();
		} else {
			await expect( viewer ).toHaveCount( 0 );
		}
	}
	await context.close();
} );

test( "the list reloads when the tab is shown again, after a change made elsewhere", async ( { browser } ) => {
	const { context, page } = await openAs( browser, "owner" );
	await expect( member( page, "viewer1" ) ).toBeVisible();
	const other             = await context.newPage();
	await other.goto( "/accounts" );
	await member( other, "viewer1" ).getByRole( "button", { name: "Remove", exact: true } ).click();
	await other.getByRole( "button", { name: "Remove account" } ).click();
	await expect( member( other, "viewer1" ) ).toHaveCount( 0 );
	await other.close();
	await page.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await expect( member( page, "viewer1" ) ).toHaveCount( 0 );
	await context.close();
} );

test( "editors, viewers and signed-out browsers get no account management", async ( { browser } ) => {
	for ( const role of [ "editor", "viewer" ] as const ) {
		const { context, page } = await openAs( browser, role, "/" );
		await expect( page.getByText( `${ role }1 · ${ role === "editor" ? "Editor" : "Viewer" }` ) ).toBeVisible();
		await expect( page.getByRole( "link", { name: "Accounts", exact: true } ) ).toHaveCount( 0 );
		await page.goto( "/accounts" );
		await expect(
			page.getByText( /^Only the owner manages accounts\. You are signed in as / )
		).toBeVisible();
		await expect( page.getByRole( "region", { name: "Add an account" } ) ).toHaveCount( 0 );
		await expect( members( page ) ).toHaveCount( 0 );
		await context.close();
	}

	const { context, page } = await openAs( browser );
	await expect( page.getByText( "Sign in as the owner to manage accounts." ) ).toBeVisible();
	await expect( page.getByRole( "link", { name: "Sign in", exact: true } ) ).toHaveAttribute(
		"href",
		"/login?next=/accounts"
	);
	await expect( page.getByLabel( "Password" ) ).toHaveCount( 0 );
	await context.close();
} );

for ( const [ name, viewport ] of [
	[ "sidebar", { width: 1280, height: 850 } ],
	[ "drawer", { width: 390, height: 800 } ],
] as const ) {
	test( `Accounts is the last group at the bottom of the ${ name }, for the owner only`, async ( {
		browser,
	} ) => {
		for ( const role of [ "owner", "editor" ] as const ) {
			const { context, page } = await openAs( browser, role, "/" );
			await page.setViewportSize( viewport );
			if ( name === "drawer" ) {
				await page.getByRole( "button", { name: "Menu", exact: true } ).click();
			}
			const menu              =
				name === "drawer"
					? page.getByRole( "dialog", { name: "Workspace menu" } )
					: page.getByRole( "complementary" );
			const nav               = menu.getByRole( "navigation", { name: "Workspace", exact: true } );
			await expect( nav.getByRole( "group" ) ).toHaveCount( role === "owner" ? 4 : 3 );
			if ( role === "editor" ) {
				await expect( nav.getByRole( "link" ) ).toHaveCount( 0 );
				await context.close();
				continue;
			}

			const accounts = nav.getByRole( "group", { name: "Accounts", exact: true } );
			// Last in reading and tab order as well as on screen.
			await expect( nav.locator( "button, a" ).last() ).toHaveText( "Accounts" );
			await expect( nav.getByRole( "group" ).last() ).toHaveAccessibleName( "Accounts" );
			await expect( accounts ).toHaveCSS( "border-top-width", "1px" );
			const recent   = ( await nav.getByRole( "group" ).nth( 2 ).boundingBox() )!;
			const own      = ( await accounts.boundingBox() )!;
			const bounds   = ( await nav.boundingBox() )!;
			// Leave the remaining navigation space above the Accounts group.
			expect( own.y - ( recent.y + recent.height ) ).toBeGreaterThan( name === "drawer" ? 16 : 40 );
			expect( bounds.y + bounds.height - ( own.y + own.height ) ).toBeGreaterThanOrEqual( 0 );
			expect( bounds.y + bounds.height - ( own.y + own.height ) ).toBeLessThanOrEqual( 40 );
			await context.close();
		}
	} );
}

test( "where accounts are off, /accounts says so", async ( { page } ) => {
	await page.goto( "/accounts" );
	await expect(
		page.getByText( "Accounts are off on this server, so there are none to manage." )
	).toBeVisible();
	await expect( page.getByLabel( "Password" ) ).toHaveCount( 0 );
} );

test( "without JavaScript, /accounts shows no password field to submit", async ( { browser } ) => {
	const context = await browser.newContext( { baseURL: origin, javaScriptEnabled: false } );
	await signInAs( context.request, "owner" );
	const page    = await context.newPage();
	await page.goto( "/accounts" );
	await expect( page.getByRole( "heading", { level: 1, name: "Accounts" } ) ).toBeVisible();
	await expect( page.locator( "input[type=password]" ) ).toHaveCount( 0 );
	await context.close();
} );

test( "/accounts fits a phone, and the owner reaches it from the workspace menu", async ( { browser } ) => {
	const { context, page } = await openAs( browser, "owner", "/" );
	await page.setViewportSize( { width: 390, height: 800 } );
	await page.getByRole( "button", { name: "Menu", exact: true } ).click();
	await page
		.getByRole( "dialog", { name: "Workspace menu" } )
		.getByRole( "link", { name: "Accounts", exact: true } )
		.click();
	await expect( page ).toHaveURL( `${ origin }/accounts` );
	await expect( member( page, "editor1" ) ).toBeVisible();
	await member( page, "editor1" ).getByRole( "button", { name: "Remove" } ).click();
	await expect( page.getByRole( "button", { name: "Remove account" } ) ).toBeVisible();
	expect( await page.evaluate( () => document.documentElement.scrollWidth ) ).toBeLessThanOrEqual( 390 );
	for ( const name of [ "Make viewer", "Reset password", "Remove", "Remove account", "Add account" ] ) {
		const box = await page.getByRole( "button", { name, exact: true } ).first().boundingBox();
		expect( box?.height, name ).toBeGreaterThanOrEqual( MIN_TARGET );
	}
	await context.close();
} );
