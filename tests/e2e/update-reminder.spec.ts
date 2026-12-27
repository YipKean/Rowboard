import { test, expect, type Page } from "@playwright/test";

import { version as installedVersion } from "../../package.json";

const ENDPOINT                = "**/api/latest-release";
const REMINDER                = "[data-update-reminder]";
const UPSTREAM                = "https://github.com/YipKean/Rowboard";
const HOUR                    = 60 * 60 * 1000;
const [ major, minor, patch ] = installedVersion.split( "." ).map( Number );
const nextVersion             = [ major, minor, patch + 1 ].join( "." );
const laterVersion            = [ major, minor, patch + 2 ].join( "." );

async function mockRelease( page: Page, getVersion: () => unknown ) {
	await page.route( ENDPOINT, ( route ) => route.fulfill( { json: { version: getVersion() } } ) );
}

async function advanceCheck( page: Page ) {
	const response = page.waitForResponse( ( response ) => response.url().endsWith( "/api/latest-release" ) );
	await page.clock.fastForward( HOUR );
	await response;
}

test( "dashboard shows one responsive notice with working destinations and browser-specific dismissal", async ( {
	page,
	browser,
} ) => {
	await mockRelease( page, () => nextVersion );
	await page.goto( "/" );
	const notice  = page.locator( REMINDER );
	await expect( notice ).toHaveCount( 1 );
	await expect( notice ).toContainText(
		`Rowboard v${ nextVersion } is available. You’re running v${ installedVersion }.`
	);
	await expect( page.getByRole( "status" ).filter( { hasText: `Rowboard v${ nextVersion }` } ) ).toHaveCount( 1 );
	for ( const [ label, suffix ] of [
		[ "View tags", "/tags" ],
		[ "Release notes", "/releases" ],
		[ "Upgrade guide", "#upgrade-rowboard" ],
	] ) {
		await expect( notice.getByRole( "link", { name: label } ) ).toHaveAttribute( "href", UPSTREAM + suffix );
	}
	const sidebar = page.getByRole( "button", { name: "Collapse sidebar" } );
	await sidebar.focus();
	const dismiss = notice.getByRole( "button", { name: "Dismiss update reminder" } );
	await notice.getByRole( "link", { name: "Upgrade guide" } ).focus();
	await page.keyboard.press( "Tab" );
	await expect( dismiss ).toBeFocused();
	await expect( dismiss ).not.toHaveCSS( "outline-style", "none" );
	await page.keyboard.press( "Enter" );
	await expect( notice ).toHaveCount( 0 );
	await expect( sidebar ).toBeFocused();

	const response = page.waitForResponse( ( response ) => response.url().endsWith( "/api/latest-release" ) );
	await page.reload();
	await response;
	await expect( notice ).toHaveCount( 0 );
	expect(
		await page.evaluate( ( key ) => localStorage.getItem( key ), `rowboard.dismissed-release.${ nextVersion }` )
	).toBe( "1" );

	const mobile = await browser.newPage( {
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	} );
	try {
		await mockRelease( mobile, () => nextVersion );
		await mobile.goto( page.url() );
		const mobileNotice = mobile.locator( REMINDER );
		await expect( mobileNotice ).toHaveCount( 1 );
		await expect( mobileNotice ).toBeInViewport();
		const box          = await mobileNotice.boundingBox();
		expect( box && box.x + box.width ).toBeLessThanOrEqual( 390 );
		expect( await mobile.evaluate( () => document.documentElement.scrollWidth ) ).toBeLessThanOrEqual( 390 );
		await mobile.getByRole( "button", { name: "Menu", exact: true } ).tap();
		await mobile.getByRole( "button", { name: "Lookups", exact: true } ).tap();
		await expect( mobileNotice ).toHaveCount( 1 );
		await mobileNotice.getByRole( "button", { name: "Dismiss update reminder" } ).tap();
		await expect( mobileNotice ).toHaveCount( 0 );
	} finally {
		await mobile.close();
	}
} );

test( "blocked storage keeps dismissal in memory and a later version can appear", async ( { page } ) => {
	await page.clock.install();
	await page.addInitScript( () => {
		const get                 = Storage.prototype.getItem;
		const set                 = Storage.prototype.setItem;
		Storage.prototype.getItem = function ( key ) {
			if ( key.startsWith( "rowboard.dismissed-release." ) ) {
				throw new DOMException( "Blocked", "SecurityError" );
			}
			return get.call( this, key );
		};
		Storage.prototype.setItem = function ( key, value ) {
			if ( key.startsWith( "rowboard.dismissed-release." ) ) {
				throw new DOMException( "Blocked", "SecurityError" );
			}
			return set.call( this, key, value );
		};
	} );
	let version  = nextVersion;
	await mockRelease( page, () => version );
	await page.goto( "/" );
	const notice = page.locator( REMINDER );
	await notice.getByRole( "button", { name: "Dismiss update reminder" } ).click();
	await advanceCheck( page );
	await expect( notice ).toHaveCount( 0 );
	version      = laterVersion;
	await advanceCheck( page );
	await expect( notice ).toContainText( `Rowboard v${ laterVersion } is available` );
} );

test( "the installed tag stays quiet and invalid, failed or equal checks clear an earlier notice", async ( {
	page,
} ) => {
	await page.clock.install();
	let version    = installedVersion;
	let fail       = false;
	await page.route( ENDPOINT, ( route ) =>
		fail ? route.fulfill( { status: 503 } ) : route.fulfill( { json: { version } } )
	);
	const response = page.waitForResponse( ( response ) => response.url().endsWith( "/api/latest-release" ) );
	await page.goto( "/" );
	await response;
	const notice   = page.locator( REMINDER );
	await expect( notice ).toHaveCount( 0 );
	for ( const next of [ `${ laterVersion }-beta`, installedVersion, "error" ] ) {
		version = laterVersion;
		await advanceCheck( page );
		await expect( notice ).toBeVisible();
		version = next;
		fail    = next === "error";
		await advanceCheck( page );
		await expect( notice ).toHaveCount( 0 );
	}
} );

for ( const device of [ "desktop", "mobile" ] ) {
	test( `workspace settings shows the installed version without an update on ${ device }`, async ( {
		page,
	} ) => {
		const mobile  = device === "mobile";
		if ( mobile ) {
			await page.setViewportSize( { width: 390, height: 844 } );
		}
		await mockRelease( page, () => installedVersion );
		const checked = page.waitForResponse( ( response ) => response.url().endsWith( "/api/latest-release" ) );
		await page.goto( "/" );
		await checked;
		await expect( page.locator( REMINDER ) ).toHaveCount( 0 );
		if ( mobile ) {
			await page.getByRole( "button", { name: "Menu", exact: true } ).click();
		}
		await page.getByRole( "button", { name: "Workspace settings", exact: true } ).click();
		const footer  = page.getByRole( "dialog", { name: "Workspace settings" } ).locator( "footer" );
		await expect( footer.getByText( `Rowboard v${ installedVersion }`, { exact: true } ) ).toBeInViewport();
		const notes   = footer.getByRole( "link", { name: "Release notes" } );
		await expect( notes ).toBeInViewport();
		await expect( notes ).toHaveAttribute( "href", `${ UPSTREAM }/releases` );
		await expect( footer.locator( ".." ) ).toHaveCSS( "opacity", "1" );
	} );
}
