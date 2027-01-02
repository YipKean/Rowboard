import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fetchSession, parseSession, safeNextPath, signIn, signOut } from "@/lib/session/session";

function fakeFetch( context: TestContext, ...responses: Array<Response | Error> ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, "fetch" );
	context.after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, "fetch", original );
		}
	} );
	Object.defineProperty( globalThis, "fetch", {
		configurable: true,
		value: async () => {
			const next = responses.shift();
			if ( !next || next instanceof Error ) {
				throw next ?? new Error( "No response left." );
			}
			return next;
		},
	} );
}

test( "only a same-origin path is followed after sign-in", () => {
	assert.equal( safeNextPath( "/" ), "/" );
	assert.equal( safeNextPath( "/?view=a" ), "/?view=a" );
	assert.equal( safeNextPath( "/prototypes/transaction-review" ), "/prototypes/transaction-review" );
	for ( const unsafe of [
		undefined,
		null,
		"",
		[ "/a", "/b" ],
		"dashboard",
		"https://evil.example/",
		"//evil.example",
		"/\\evil.example",
		"/\t/evil.example",
		"/\n/evil.example",
		"/a\u0000b",
		"javascript:alert(1)",
	] ) {
		assert.equal( safeNextPath( unsafe ), "/", String( unsafe ) );
	}
} );

test( "the session response says whether accounts are on and who is signed in", () => {
	assert.deepEqual( parseSession( { enabled: false } ), { status: "off" } );
	assert.deepEqual( parseSession( { enabled: true, user: null } ), { status: "signedOut" } );
	assert.deepEqual( parseSession( { enabled: true } ), { status: "signedOut" } );
	assert.deepEqual( parseSession( { enabled: true, user: null, demo: true } ), {
		status: "signedOut",
		demo: true,
	} );
	assert.deepEqual( parseSession( { enabled: false, demo: true } ), { status: "off", demo: true } );
	assert.deepEqual( parseSession( { enabled: true, user: null, demo: "true" } ), { status: "signedOut" } );
	assert.deepEqual(
		parseSession( { enabled: true, user: { username: "kim", role: "viewer", scope: "0123456789abcdef" } } ),
		{ status: "signedIn", username: "kim", role: "viewer", scope: "0123456789abcdef" }
	);
	for ( const bad of [
		null,
		{},
		{ enabled: "yes" },
		{ enabled: true, user: { username: "kim", role: "admin", scope: "0123456789abcdef" } },
		// Without a valid cache scope the page could not tell this account's copy from another's.
		{ enabled: true, user: { username: "kim", role: "viewer" } },
		{ enabled: true, user: { username: "kim", role: "viewer", scope: "../0123456789ab" } },
	] ) {
		assert.deepEqual( parseSession( bad ), { status: "unavailable" } );
	}
} );

test( "an unreachable or failing server leaves the session unknown", async ( context ) => {
	fakeFetch( context, new TypeError( "offline" ), new Response( "x", { status: 500 } ) );
	assert.deepEqual( await fetchSession(), { status: "unavailable" } );
	assert.deepEqual( await fetchSession(), { status: "unavailable" } );
} );

test( "sign-in results tell wrong credentials, accounts off, failures and no connection apart", async ( context ) => {
	fakeFetch(
		context,
		Response.json( { user: {} } ),
		Response.json( {}, { status: 401 } ),
		Response.json( {}, { status: 404 } ),
		Response.json( {}, { status: 500 } ),
		new TypeError( "offline" )
	);
	assert.deepEqual(
		[
			await signIn( "a", "b" ),
			await signIn( "a", "b" ),
			await signIn( "a", "b" ),
			await signIn( "a", "b" ),
			await signIn( "a", "b" ),
		],
		[ "failed", "invalid", "off", "failed", "network" ]
	);
} );

test( "a successful sign-in records the account's cache scope before the dashboard opens", async ( context ) => {
	const values   = new Map<string, string>();
	const original = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	context.after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, "localStorage", original );
		} else {
			Reflect.deleteProperty( globalThis, "localStorage" );
		}
	} );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => values.get( key ) ?? null,
			setItem: ( key: string, value: string ) => values.set( key, value ),
			removeItem: ( key: string ) => values.delete( key ),
		},
	} );
	fakeFetch(
		context,
		Response.json( { user: { username: "kim", role: "editor", scope: "0123456789abcdef" } } )
	);
	assert.equal( await signIn( "kim", "password1234" ), "ok" );
	assert.equal( values.get( "general-data-dashboard.workspace-scope.v1" ), "account:0123456789abcdef" );
} );

test( "a 429 sign-in carries the Retry-After wait, or a minute when the header is missing or bad", async ( context ) => {
	fakeFetch(
		context,
		Response.json( {}, { status: 429, headers: { "Retry-After": "240" } } ),
		Response.json( {}, { status: 429 } ),
		Response.json( {}, { status: 429, headers: { "Retry-After": "soon" } } )
	);
	assert.deepEqual(
		[ await signIn( "a", "b" ), await signIn( "a", "b" ), await signIn( "a", "b" ) ],
		[ { limited: 240 }, { limited: 60 }, { limited: 60 } ]
	);
} );

test( "sign-out reports whether the server ended the session", async ( context ) => {
	fakeFetch(
		context,
		Response.json( { ok: true } ),
		Response.json( {}, { status: 500 } ),
		new TypeError( "offline" )
	);
	assert.deepEqual( [ await signOut(), await signOut(), await signOut() ], [ true, false, null ] );
} );
