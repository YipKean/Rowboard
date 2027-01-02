import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import { EMPTY_FORMATS } from "@/lib/messageFormats/document";
import { withDemo } from "../../support/demoMode";
import { cookieFor, tempDataDir } from "../../support/serverSession";
import * as formatsRoute from "@/app/api/message-formats/route";
import * as reviewRoute from "@/app/api/review/route";
import * as sourcesRoute from "@/app/api/sources/route";
import * as viewsRoute from "@/app/api/views/route";

const routes = [ formatsRoute, reviewRoute, viewsRoute ];

function send( method: string, cookie?: string, body?: string ) {
	return new Request( "http://localhost/api/test", {
		method,
		headers: { "content-type": "application/json", ...( cookie && { cookie } ) },
		body,
	} );
}

// Everything but exactly "true" is off.
for ( const setting of [ undefined, "", "false", "1", "yes", "TRUE" ] ) {
	test( `DEMO=${ setting ?? "(not set)" } changes no answer`, async ( context ) => {
		await tempDataDir( context );
		withDemo( context, setting );
		for ( const route of routes ) {
			const refused = await route.GET( send( "GET" ) );
			assert.equal( refused.status, 401 );
			assert.deepEqual( await refused.json(), {
				error: "Sign in to use the workspace.",
				signedIn: false,
			} );
		}
		process.env.DATA_DIR = "off";
		assert.deepEqual( await ( await formatsRoute.GET( send( "GET" ) ) ).json(), { enabled: false } );
	} );
}

test( "a demo still refuses every save without an account, and stores nothing", async ( context ) => {
	const dir    = await tempDataDir( context );
	// Opens the account database, so the folder holds only that.
	await cookieFor( dir, "viewer" );
	const before = await readdir( dir );
	withDemo( context, "true" );
	for ( const route of routes ) {
		for ( const cookie of [ undefined, "dashboard_session=expired" ] ) {
			const read  = await route.GET( send( "GET", cookie ) );
			assert.equal( read.status, 401 );
			assert.equal( ( await read.json() ).demo, true );
			const write = await route.PUT(
				send( "PUT", cookie, JSON.stringify( { baseRevision: "", formats: EMPTY_FORMATS } ) )
			);
			assert.equal( write.status, 401 );
		}
	}
	assert.deepEqual( await readdir( dir ), before );
} );

test( "a demo gives accounts the same answers and the same roles", async ( context ) => {
	const dir    = await tempDataDir( context );
	const viewer = await cookieFor( dir, "viewer" );
	const editor = await cookieFor( dir, "editor" );
	const body   = JSON.stringify( { baseRevision: "", formats: EMPTY_FORMATS } );
	withDemo( context, "true" );
	const read   = await formatsRoute.GET( send( "GET", viewer ) );
	assert.equal( read.status, 200 );
	assert.equal( "demo" in ( await read.json() ), false );
	const denied = await formatsRoute.PUT( send( "PUT", viewer, body ) );
	assert.equal( denied.status, 403 );
	assert.equal( "demo" in ( await denied.json() ), false );
	assert.equal( ( await formatsRoute.PUT( send( "PUT", editor, body ) ) ).status, 200 );
} );

test( "a demo without accounts says so, and still takes no saves", async ( context ) => {
	await tempDataDir( context );
	process.env.DATA_DIR = "off";
	withDemo( context, "true" );
	assert.deepEqual( await ( await formatsRoute.GET( send( "GET" ) ) ).json(), { enabled: false, demo: true } );
	assert.equal( ( await formatsRoute.PUT( send( "PUT", undefined, "{}" ) ) ).status, 404 );
} );

test( "the list of sources names a demo only to somebody without an account", async ( context ) => {
	const dir            = await tempDataDir( context );
	const viewer         = await cookieFor( dir, "viewer" );
	const ask            = async ( cookie?: string ) => ( await sourcesRoute.GET( send( "GET", cookie ) ) ).json();
	withDemo( context, "true" );
	assert.equal( ( await ask() ).demo, true );
	assert.equal( "demo" in ( await ask( viewer ) ), false );
	process.env.DATA_DIR = "off";
	assert.equal( ( await ask() ).demo, true );
	process.env.DEMO     = "false";
	assert.equal( "demo" in ( await ask() ), false );
} );
