import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

const OPENING = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-site": "none" };
const before  = process.env.DEMO;

function ask( path: string, headers: Record<string, string> = OPENING ) {
	return proxy( new NextRequest( `http://dashboard.test${ path }`, { headers } ) );
}
function setDemo( value: string | undefined ) {
	if ( value === undefined ) {
		delete process.env.DEMO;
	} else {
		process.env.DEMO = value;
	}
}
afterEach( () => setDemo( before ) );

describe( "the welcome page with DEMO off", () => {
	beforeEach( () => setDemo( undefined ) );

	test( "the dashboard opens as always and sets nothing", () => {
		const response = ask( "/" );
		assert.equal( response.status, 200 );
		assert.equal( response.headers.get( "location" ), null );
		assert.equal( response.headers.get( "set-cookie" ), null );
		assert.equal(
			ask( "/", { ...OPENING, cookie: "dashboard_welcome=shown" } ).headers.get( "set-cookie" ),
			null
		);
	} );

	test( "the welcome page and anything under it don't exist", () => {
		for ( const path of [ "/welcome", "/welcome/picture" ] ) {
			const response = ask( path );
			assert.equal( response.headers.get( "x-middleware-rewrite" ), "http://dashboard.test/not-found" );
			assert.equal( response.headers.get( "set-cookie" ), null );
			assert.match( response.headers.get( "content-security-policy" ) ?? "", /frame-ancestors 'none'/ );
		}
		assert.equal( ask( "/welcomes" ).headers.get( "x-middleware-rewrite" ), null );
	} );
} );

describe( "the welcome page with DEMO on", () => {
	beforeEach( () => setDemo( "true" ) );

	test( "a new visitor is sent there, and no cache keeps that answer", () => {
		const response = ask( "/" );
		assert.equal( response.status, 307 );
		assert.equal( response.headers.get( "location" ), "http://dashboard.test/welcome" );
		assert.equal( response.headers.get( "cache-control" ), "no-store" );
		assert.equal( response.headers.get( "set-cookie" ), null );
	} );

	test( "the page marks the browser, and the dashboard opens from then on", () => {
		const cookie = ask( "/welcome" ).headers.get( "set-cookie" ) ?? "";
		assert.match( cookie, /^dashboard_welcome=shown; / );
		const next   = ask( "/", { ...OPENING, cookie: cookie.split( ";" )[ 0 ] } );
		assert.equal( next.status, 200 );
		assert.match( next.headers.get( "set-cookie" ) ?? "", /^dashboard_welcome=shown; .*Max-Age=31536000/ );
	} );

	test( "a page fetched ahead of time doesn't count as shown", () => {
		assert.equal(
			ask( "/welcome", { ...OPENING, "sec-purpose": "prefetch" } ).headers.get( "set-cookie" ),
			null
		);
	} );

	test( "the service worker's own read of the dashboard gets the dashboard and no cookie", () => {
		const response = ask( "/", {
			"sec-fetch-mode": "cors",
			"sec-fetch-dest": "empty",
			"sec-fetch-site": "same-origin",
		} );
		assert.equal( response.status, 200 );
		assert.equal( response.headers.get( "location" ), null );
		assert.equal( response.headers.get( "set-cookie" ), null );
	} );

	test( "someone who signed in and a link inside Rowboard go straight to the dashboard", () => {
		assert.equal( ask( "/", { ...OPENING, cookie: "dashboard_session=abc" } ).status, 200 );
		assert.equal( ask( "/", { ...OPENING, "sec-fetch-site": "same-origin" } ).status, 200 );
	} );

	test( "other addresses are left alone, and only the dashboard may run WebAssembly", () => {
		for ( const path of [ "/login", "/accounts", "/api/health" ] ) {
			assert.equal( ask( path ).headers.get( "location" ), null );
			assert.equal( ask( path ).headers.get( "set-cookie" ), null );
		}
		assert.doesNotMatch( ask( "/welcome" ).headers.get( "content-security-policy" ) ?? "", /wasm/ );
	} );
} );
