import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { serverOrigin as origin, serverViewsDir, signInAs } from "./serverViews";

export const phoneViewport   = { width: 390, height: 844 };
export const desktopViewport = { width: 1280, height: 850 };
export const viewsFile       = path.join( serverViewsDir, "views.json" );

export async function openEditor( browser: Browser, viewport: typeof phoneViewport ) {
	const context = await browser.newContext( { baseURL: origin, viewport } );
	await signInAs( context.request, "editor" );
	const page    = await context.newPage();
	await page.goto( "/" );
	return { context, page };
}

export async function openSettings( page: Page ) {
	const menu     = page.getByRole( "button", { name: "Menu", exact: true } );
	const settings = page.getByRole( "button", { name: "Workspace settings", exact: true } );
	// The account workspace mounts after navigation. Wait before choosing the mobile or desktop path.
	await menu.or( settings ).first().waitFor();
	if ( await menu.isVisible() ) {
		await menu.click();
	}
	await settings.click();
	return page.getByRole( "dialog", { name: "Workspace settings", exact: true } );
}

export async function saveViewName( page: Page, name: string ) {
	const settings = await openSettings( page );
	await settings.getByRole( "textbox", { name: "View name", exact: true } ).fill( name );
	await settings.getByRole( "button", { name: "Save view", exact: true } ).click();
	return settings;
}

export async function savedName() {
	try {
		const saved = JSON.parse( await readFile( viewsFile, "utf8" ) );
		return saved.views[ 0 ].name as string;
	} catch {
		return null;
	}
}

/** The offline draft keys this browser holds, for any account. */
export function draftKeys( page: Page ) {
	return page.evaluate( () =>
		Object.keys( localStorage ).filter( ( key ) =>
			key.startsWith( "general-data-dashboard.offline-view-draft.v1." )
		)
	);
}

/** Makes this page's view saves fail as if the connection dropped, while the browser stays online. */
export function dropViewSaves( page: Page ) {
	return page.route( "**/api/views", ( route ) =>
		route.request().method() === "PUT" ? route.abort( "internetdisconnected" ) : route.continue()
	);
}
