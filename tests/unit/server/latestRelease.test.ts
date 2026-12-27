import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GET } from "@/app/api/latest-release/route";
import { latestRelease } from "@/server/latestRelease";
import { cookieFor, tempDataDir } from "../../support/serverSession";

const HOUR     = 60 * 60 * 1000;
const API      = "https://api.github.com/repos/YipKean/Rowboard/tags";
const endpoint = "http://localhost/api/latest-release";
const archived = Array.from( { length: 99 }, ( _, index ) => `archive/${ index }` );
// Each case begins after the shared cache from the previous case expires.
let start      = Date.UTC( 2030, 0, 1 );

function mockFetch(
	context: TestContext,
	answer: ( url: string, init: RequestInit ) => Response | Promise<Response>
) {
	start += 24 * HOUR;
	context.mock.timers.enable( { apis: [ "Date" ], now: start } );
	return context.mock.method( globalThis, "fetch", async ( url: string, init: RequestInit ) =>
		answer( url, init )
	);
}

function tags( ...names: string[] ) {
	return Response.json( names.map( ( name ) => ( { name } ) ) );
}

test( "concurrent requests share a fixed, anonymous paginated scan and cache the numeric maximum", async ( context ) => {
	const fetch        = mockFetch( context, ( url ) =>
		url.endsWith( "page=1" )
			? tags( ...archived, "v1.9.0" )
			: tags( "v1.10.0", "v1.03.0", "v2.0.0-beta", "v1.2.0" )
	);
	const a            = latestRelease();
	const b            = latestRelease();
	assert.equal( a, b );
	assert.deepEqual( await Promise.all( [ a, b ] ), [ "1.10.0", "1.10.0" ] );
	context.mock.timers.setTime( start + HOUR - 1 );
	assert.equal( await latestRelease(), "1.10.0" );
	assert.deepEqual(
		fetch.mock.calls.map( ( { arguments: [ url ] } ) => url ),
		[ `${ API }?per_page=100&page=1`, `${ API }?per_page=100&page=2` ]
	);
	const [ , first ]  = fetch.mock.calls[ 0 ].arguments;
	const [ , second ] = fetch.mock.calls[ 1 ].arguments;
	assert.ok( first && second );
	assert.equal( first.signal, second.signal );
	assert.deepEqual( [ ...new Headers( first.headers ).keys() ], [ "accept", "x-github-api-version" ] );
	assert.equal( first.credentials, "omit" );
	assert.equal( first.redirect, "error" );
} );

test( "missing tags, malformed payloads and an unfinished scan yield unknown", async ( context ) => {
	let answer  = () => tags( "archive/old", "v5.0.0-rc.1" );
	const fetch = mockFetch( context, () => answer() );
	assert.equal( await latestRelease(), null );
	answer      = () => Response.json( [ { name: "v1.4.0" }, { name: 7 } ] );
	context.mock.timers.setTime( start + HOUR );
	assert.equal( await latestRelease(), null );
	answer      = () => tags( ...archived, "v99.0.0" );
	context.mock.timers.setTime( start + 2 * HOUR );
	assert.equal( await latestRelease(), null );
	assert.equal( fetch.mock.callCount(), 12 );
} );

test( "offline or timed-out scans clear the old result and wait an hour before recovery", async ( context ) => {
	let fail: "offline" | "timeout" | undefined;
	const fetch   = mockFetch( context, ( _, init ) => {
		if ( fail === "offline" ) {
			throw new TypeError( "offline" );
		}
		init.signal?.throwIfAborted();
		return tags( "v1.2.0" );
	} );
	assert.equal( await latestRelease(), "1.2.0" );
	fail          = "offline";
	context.mock.timers.setTime( start + HOUR );
	assert.equal( await latestRelease(), null );
	fail          = "timeout";
	const timeout = context.mock.method( AbortSignal, "timeout", ( ms: number ) => {
		assert.equal( ms, 8000 );
		return AbortSignal.abort( new DOMException( "deadline", "TimeoutError" ) );
	} );
	context.mock.timers.setTime( start + 2 * HOUR );
	assert.equal( await latestRelease(), null );
	assert.equal( await latestRelease(), null );
	assert.equal( fetch.mock.callCount(), 3 );
	timeout.mock.restore();
	fail          = undefined;
	context.mock.timers.setTime( start + 3 * HOUR );
	assert.equal( await latestRelease(), "1.2.0" );
	assert.equal( fetch.mock.callCount(), 4 );
} );

test( "429 respects the longer retry hint and recovers on the next eligible request", async ( context ) => {
	let throttled = true;
	const fetch   = mockFetch( context, () =>
		throttled
			? new Response( null, {
					status: 429,
					headers: {
						"Retry-After": "7200",
						"X-RateLimit-Reset": String( ( start + 3 * HOUR ) / 1000 ),
					},
				} )
			: tags( "v1.4.0" )
	);
	assert.equal( await latestRelease(), null );
	throttled     = false;
	context.mock.timers.setTime( start + 3 * HOUR - 1 );
	assert.equal( await latestRelease(), null );
	assert.equal( fetch.mock.callCount(), 1 );
	context.mock.timers.setTime( start + 3 * HOUR );
	assert.equal( await latestRelease(), "1.4.0" );
	assert.equal( fetch.mock.callCount(), 2 );
} );

test( "denials never query GitHub, and viewers and accounts-off get the minimal no-store response", async ( context ) => {
	const fetch          = mockFetch( context, () => tags( "v1.4.0" ) );
	const dir            = await tempDataDir( context );
	const denied         = await GET( new Request( endpoint ) );
	assert.equal( denied.status, 401 );
	assert.deepEqual( await denied.json(), { error: "Sign in to use the workspace.", signedIn: false } );
	assert.equal( fetch.mock.callCount(), 0 );
	const cookie         = await cookieFor( dir, "viewer" );
	const allowed        = await GET( new Request( endpoint, { headers: { cookie } } ) );
	assert.equal( allowed.status, 200 );
	assert.equal( allowed.headers.get( "cache-control" ), "no-store" );
	assert.deepEqual( await allowed.json(), { version: "1.4.0" } );
	process.env.DATA_DIR = "off";
	assert.deepEqual( await ( await GET( new Request( endpoint ) ) ).json(), { version: "1.4.0" } );
	assert.equal( fetch.mock.callCount(), 1 );
} );
