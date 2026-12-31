import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GET } from "@/app/api/sources/route";
import { readNotifications } from "@/features/notifications/server/notificationsReader";
import { MAX_LIVE_SOURCES } from "@/lib/datasets/liveSources";
import { cookieFor, tempDataDir } from "../../support/serverSession";
import { builtInSources, liveSources, parseLiveSourceSetting, sourceOrigin } from "@/server/liveSources";

const shop = { id: "shop", label: "Shop phone", url: "https://shop.example.com" };
const till = { id: "till-2", label: "Till", url: "http://127.0.0.1:3103/" };
const kept = { id: "kept", label: "Kept here", uploadToken: " private-upload ", readToken: "private-read" };

function setEnv( context: TestContext, name: string, value: string ) {
	const original      = process.env[ name ];
	process.env[ name ] = value;
	context.after( () => {
		if ( original === undefined ) {
			delete process.env[ name ];
		} else {
			process.env[ name ] = original;
		}
	} );
}

test( "a valid list keeps its order and reduces each address to an origin", () => {
	assert.deepEqual( parseLiveSourceSetting( JSON.stringify( [ shop, till ] ) ), {
		sources: [
			{ id: "shop", label: "Shop phone", origin: "https://shop.example.com" },
			{ id: "till-2", label: "Till", origin: "http://127.0.0.1:3103" },
		],
		problems: [],
	} );
} );

test( "a bad entry is left out, named without its address, and the others still work", () => {
	const bad = [
		null,
		"shop",
		{ ...till, id: "Till 2" },
		{ ...till, id: "a".repeat( 41 ) },
		{ ...till, id: "bundled-demo" },
		{ ...till, id: "configured-notification-receiver" },
		{ ...till, label: "  " },
		{ ...till, url: undefined },
		{ ...till, url: "private.example.com" },
		{ ...till, url: "file:///private" },
		{ ...till, url: "https://user:private@example.com" },
		{ ...till, url: "https://private.example.com/path" },
		{ ...till, url: "https://private.example.com/?token=1" },
		{ ...kept, readToken: undefined },
		{ ...kept, uploadToken: "  " },
		{ ...kept, readToken: 5 },
		{ ...kept, url: "https://private.example.com" },
		{ ...kept, url: "" },
	];
	for ( const entry of bad ) {
		const { sources, problems } = parseLiveSourceSetting( JSON.stringify( [ entry, shop ] ) );
		assert.deepEqual(
			sources.map( ( source ) => source.id ),
			[ "shop" ],
			JSON.stringify( entry )
		);
		assert.equal( problems.length, 1 );
		assert.doesNotMatch( problems[ 0 ], /private/ );
	}
} );

test( "a repeated ID keeps the first entry, and the list stops at its limit", () => {
	const repeated = parseLiveSourceSetting( JSON.stringify( [ shop, { ...till, id: "shop" } ] ) );
	assert.deepEqual( repeated.sources, [
		{ id: "shop", label: "Shop phone", origin: "https://shop.example.com" },
	] );
	assert.equal( repeated.problems.length, 1 );

	const many = Array.from( { length: MAX_LIVE_SOURCES + 1 }, ( _, index ) => ( {
		...shop,
		id: `shop-${ index }`,
	} ) );
	const kept = parseLiveSourceSetting( JSON.stringify( many ) );
	assert.equal( kept.sources.length, MAX_LIVE_SOURCES );
	assert.equal( kept.problems.length, 1 );
} );

test( "text that is not a JSON list gives no sources and one problem", () => {
	for ( const setting of [ "shop=https://shop.example.com", "{}", '"shop"', "null" ] ) {
		const { sources, problems } = parseLiveSourceSetting( setting );
		assert.deepEqual( sources, [], setting );
		assert.equal( problems.length, 1 );
	}
} );

test( "the setting is read once per value, warns once, and keeps addresses on the server", ( context ) => {
	const warnings: string[] = [];
	context.mock.method( console, "warn", ( message: string ) => warnings.push( message ) );
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop, { ...till, label: "" } ] ) );
	assert.deepEqual( liveSources(), [ { id: "shop", label: "Shop phone" } ] );
	assert.deepEqual( liveSources(), [ { id: "shop", label: "Shop phone" } ] );
	assert.equal( warnings.length, 1 );

	assert.equal( sourceOrigin( "shop" ), "https://shop.example.com" );
	assert.equal( sourceOrigin( "till-2" ), undefined );
	assert.equal( sourceOrigin( null ), "http://127.0.0.1:3000" );

	process.env.LIVE_SOURCES = "";
	assert.deepEqual( liveSources(), [] );
	assert.equal( sourceOrigin( "shop" ), undefined );
} );

test( "a source with tokens is for the built-in receiver, and its tokens never reach the browser", async ( context ) => {
	context.mock.method( console, "warn", () => {} );
	setEnv( context, "DATA_DIR", "off" );
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop, kept ] ) );
	assert.deepEqual( builtInSources(), {
		sources: [ { id: "kept", uploadToken: "private-upload", readToken: "private-read" } ],
		complete: true,
	} );
	assert.equal( sourceOrigin( "kept" ), undefined );
	const reply = await GET( new Request( "http://localhost/api/sources" ) );
	assert.deepEqual( await reply.json(), {
		sources: [
			{ id: "shop", label: "Shop phone" },
			{ id: "kept", label: "Kept here" },
		],
		receivedOrder: [ "kept" ],
	} );

	process.env.LIVE_SOURCES = JSON.stringify( [ { ...kept, label: "" } ] );
	assert.deepEqual( builtInSources(), { sources: [], complete: false } );
} );

test( "each source is read at its own address, and the source name is not forwarded", async ( context ) => {
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop, till ] ) );
	const calls: { url: string; token: string }[] = [];
	context.mock.method( globalThis, "fetch", async ( url: string, options: RequestInit ) => {
		calls.push( { url, token: ( options.headers as Record<string, string> ).Authorization } );
		return Response.json( { items: [], nextCursor: null } );
	} );
	const read                                    = ( query: string, token: string, kind: "list" | "apps" | "detail" = "list", id?: string ) =>
		readNotifications(
			new Request( `http://localhost/api/notifications${ query }`, {
				headers: { Authorization: `Bearer ${ token }` },
			} ),
			kind,
			id
		);
	const id                                      = "00000000-0000-4000-8000-000000000001";
	await read( "?limit=5&source=shop", "token-shop" );
	await read( "?source=till-2", "token-till", "apps" );
	await read( "?source=till-2", "token-till", "detail", id );
	await read( "?limit=5", "token-first" );
	assert.deepEqual( calls, [
		{ url: "https://shop.example.com/api/notifications?limit=5", token: "Bearer token-shop" },
		{ url: "http://127.0.0.1:3103/api/notification-apps", token: "Bearer token-till" },
		{ url: `http://127.0.0.1:3103/api/notifications/${ id }`, token: "Bearer token-till" },
		{ url: "http://127.0.0.1:3000/api/notifications?limit=5", token: "Bearer token-first" },
	] );
} );

test( "an unknown source is refused before any address is contacted", async ( context ) => {
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop ] ) );
	const upstream = context.mock.method( globalThis, "fetch", async () => Response.json( {} ) );
	const headers  = { Authorization: "Bearer token" };
	for ( const query of [
		"source=till-2",
		"source=",
		"source=https://evil.example",
		"source=shop&source=shop",
	] ) {
		const response = await readNotifications(
			new Request( `http://localhost/api/notifications?${ query }`, { headers } ),
			"list"
		);
		assert.equal( response.status, 400, query );
	}
	assert.equal( upstream.mock.callCount(), 0 );
} );

test( "the list needs a session when accounts are on, and never holds an address", async ( context ) => {
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop ] ) );
	const viewer  = await cookieFor( await tempDataDir( context ), "viewer" );
	const get     = ( cookie?: string ) =>
		GET( new Request( "http://localhost/api/sources", { headers: cookie ? { cookie } : {} } ) );
	const refused = await get();
	assert.equal( refused.status, 401 );
	assert.doesNotMatch( await refused.text(), /shop/ );
	assert.equal( ( await get( "dashboard_session=expired" ) ).status, 401 );

	const allowed = await get( viewer );
	assert.equal( allowed.status, 200 );
	assert.equal( allowed.headers.get( "cache-control" ), "no-store" );
	assert.deepEqual( await allowed.json(), { sources: [ { id: "shop", label: "Shop phone" } ] } );

	process.env.DATA_DIR = "off";
	assert.deepEqual( await ( await get() ).json(), { sources: [ { id: "shop", label: "Shop phone" } ] } );
} );
