import { rm } from "node:fs/promises";
import path from "node:path";
import type { APIRequestContext } from "@playwright/test";
import { openAccountDb } from "../../src/server/accounts/accountDb.mjs";
import { testAccounts, type TestRole } from "./accounts";

// The Playwright server on port 3102 saves views, review data and accounts here. Only the server-*.spec.ts
// files and the sign-in spec use it.
export const serverViewsDir = path.resolve( "test-results/server-views-data" );

export const serverOrigin = "http://127.0.0.1:3102";

const workspaceFiles = [ "views.json", "review.json", "source-fields.json", "message-formats.json" ];

/**
 * Empties the saved workspace. The accounts database stays: the running server holds it open, and
 * Windows refuses to delete a file that is open. Its imported datasets are deleted row by row.
 */
export async function resetServerData() {
	await Promise.all( workspaceFiles.map( ( file ) => rm( path.join( serverViewsDir, file ), { force: true } ) ) );
	const db = openAccountDb( serverViewsDir );
	try {
		db.exec( "DELETE FROM datasets" );
	} finally {
		db.close();
	}
}

/** Signs `request` in to the 3102 server; its browser context or request fixture then carries the session cookie. */
export async function signInAs( request: APIRequestContext, role: TestRole = "editor", origin = serverOrigin ) {
	const response = await request.post( `${ origin }/api/session`, { data: testAccounts[ role ] } );
	if ( !response.ok() ) {
		throw new Error( `Signing in as ${ role } failed with ${ response.status() }.` );
	}
}

export async function datasetHeaders( request: APIRequestContext ) {
	const response = await request.get( `${ serverOrigin }/api/session` );
	const { user } = await response.json();
	if ( !user?.scope ) {
		throw new Error( "Dataset test request needs an account scope." );
	}
	return { "X-Workspace-Scope": user.scope as string };
}
