import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import * as sourceTokens from "@/app/api/source-tokens/route";
import { GET as readList } from "@/app/api/notifications/route";
import { FIRST_SOURCE_ID } from "@/lib/datasets/liveSources";
import { logout, sessionUser } from "@/server/accounts/sessions";
import { cookieFor, tempDataDir } from "../../../support/serverSession";

const token = "synthetic-read-token";
const shop  = { id: "shop", label: "Shop phone", url: "https://shop.example.com" };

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

async function member( dir: string, role: "viewer" | "owner" = "viewer" ) {
	const cookie  = await cookieFor( dir, role );
	const session = cookie.slice( cookie.indexOf( "=" ) + 1 );
	return { cookie, session, scope: sessionUser( dir, session )!.scope };
}

type Who = { cookie?: string; scope?: string };

function request( method: string, { cookie, scope }: Who, body?: BodyInit, query = "" ) {
	const headers: Record<string, string> = { "content-type": "application/json" };
	if ( cookie ) {
		headers.cookie = cookie;
	}
	if ( scope ) {
		headers[ "X-Workspace-Scope" ] = scope;
	}
	return new Request( `http://localhost/api/source-tokens${ query }`, {
		method,
		headers,
		body,
		duplex: "half",
	} as RequestInit );
}

const save   = ( who: Who, sourceId: string, value = token ) =>
	sourceTokens.PUT( request( "PUT", who, JSON.stringify( { sourceId, token: value } ) ) );
const forget = ( who: Who, sourceId: string ) =>
	sourceTokens.DELETE( request( "DELETE", who, undefined, `?source=${ sourceId }` ) );
const listed = async ( who: Who ) => ( await ( await sourceTokens.GET( request( "GET", who ) ) ).json() ).sources;
const readAs = ( { cookie, scope }: Who, source = "", authorization?: string ) =>
	readList(
		new Request( `http://localhost/api/notifications${ source && `?source=${ source }` }`, {
			headers: {
				...( cookie && { cookie } ),
				...( scope && { "X-Workspace-Scope": scope } ),
				...( authorization && { authorization } ),
			},
		} )
	);

function answerReads( context: TestContext, respond = () => Response.json( { items: [], nextCursor: null } ) ) {
	const calls: { url: string; token: string }[] = [];
	const mocked                                  = context.mock.method( globalThis, "fetch", async ( url: string, options: RequestInit ) => {
		calls.push( { url, token: ( options.headers as Record<string, string> ).Authorization } );
		return respond();
	} );
	return { calls, mocked };
}

test( "every method needs a sign-in and the page's own account", async ( context ) => {
	const dir     = await tempDataDir( context );
	const viewer  = await member( dir );
	const owner   = await member( dir, "owner" );
	const methods = [
		( who: Who ) => sourceTokens.GET( request( "GET", who ) ),
		( who: Who ) => save( who, FIRST_SOURCE_ID ),
		( who: Who ) => forget( who, FIRST_SOURCE_ID ),
	];
	for ( const call of methods ) {
		assert.equal( ( await call( {} ) ).status, 401 );
		assert.equal( ( await call( { cookie: "dashboard_session=expired", scope: viewer.scope } ) ).status, 401 );
		assert.equal( ( await call( { cookie: viewer.cookie } ) ).status, 403 );
		assert.equal( ( await call( { cookie: viewer.cookie, scope: owner.scope } ) ).status, 403 );
		const allowed = await call( viewer );
		assert.equal( allowed.status, 200 );
		assert.equal( allowed.headers.get( "cache-control" ), "no-store" );
	}
} );

test( "a saved token is listed by source only, and only for the sign-in that saved it", async ( context ) => {
	const dir    = await tempDataDir( context );
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop ] ) );
	const phone  = await member( dir );
	const laptop = await member( dir );
	const owner  = await member( dir, "owner" );
	const saved  = await save( phone, FIRST_SOURCE_ID );
	assert.equal( ( await saved.text() ).includes( token ), false );
	assert.equal( ( await save( phone, "shop" ) ).status, 200 );
	const list   = await ( await sourceTokens.GET( request( "GET", phone ) ) ).text();
	assert.deepEqual( JSON.parse( list ), { enabled: true, sources: [ FIRST_SOURCE_ID, "shop" ], refused: [] } );
	assert.deepEqual( await listed( laptop ), [] );
	assert.deepEqual( await listed( owner ), [] );

	assert.equal( ( await forget( phone, "shop" ) ).status, 200 );
	assert.equal( ( await forget( phone, "shop" ) ).status, 200 );
	assert.deepEqual( await listed( phone ), [ FIRST_SOURCE_ID ] );
} );

test( "a request that names no source or no usable token saves nothing", async ( context ) => {
	const dir    = await tempDataDir( context );
	const viewer = await member( dir );
	for ( const [ sourceId, value ] of [
		[ "unknown", token ],
		[ FIRST_SOURCE_ID, "" ],
		[ FIRST_SOURCE_ID, " leading-space" ],
		[ FIRST_SOURCE_ID, "line\nbreak" ],
		[ FIRST_SOURCE_ID, "x".repeat( 4097 ) ],
	] ) {
		assert.equal( ( await save( viewer, sourceId, value ) ).status, 400, JSON.stringify( value.slice( 0, 20 ) ) );
	}
	assert.equal( ( await sourceTokens.PUT( request( "PUT", viewer, "null" ) ) ).status, 400 );
	assert.equal( ( await sourceTokens.DELETE( request( "DELETE", viewer ) ) ).status, 400 );
	assert.equal( ( await forget( viewer, "%00" ) ).status, 400 );
	assert.equal( ( await save( viewer, FIRST_SOURCE_ID, "x".repeat( 4096 ) ) ).status, 200 );
	assert.deepEqual( await listed( viewer ), [ FIRST_SOURCE_ID ] );
} );

test( "a sign-out while the token uploads refuses it", async ( context ) => {
	const dir      = await tempDataDir( context );
	const viewer   = await member( dir );
	let finish!: () => void;
	const body     = new ReadableStream<Uint8Array>( {
		start( controller ) {
			finish = () => {
				controller.enqueue(
					new TextEncoder().encode( JSON.stringify( { sourceId: FIRST_SOURCE_ID, token } ) )
				);
				controller.close();
			};
		},
	} );
	const response = sourceTokens.PUT( request( "PUT", viewer, body ) );
	logout( dir, viewer.session );
	finish();
	assert.equal( ( await response ).status, 401 );
} );

test( "without server storage nothing can be remembered", async ( context ) => {
	setEnv( context, "DATA_DIR", "off" );
	assert.deepEqual( await ( await sourceTokens.GET( request( "GET", {} ) ) ).json(), { enabled: false } );
	assert.equal( ( await save( {}, FIRST_SOURCE_ID ) ).status, 404 );
	assert.equal( ( await forget( {}, FIRST_SOURCE_ID ) ).status, 404 );
	const { mocked } = answerReads( context );
	assert.equal( ( await readAs( { scope: "0123456789abcdef" } ) ).status, 401 );
	assert.equal( mocked.mock.callCount(), 0 );
} );

test( "a read without a token uses the remembered one, at its own source's address", async ( context ) => {
	const dir       = await tempDataDir( context );
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop ] ) );
	const viewer    = await member( dir );
	await save( viewer, FIRST_SOURCE_ID, "first-token" );
	await save( viewer, "shop", "shop-token" );
	const { calls } = answerReads( context );
	assert.equal( ( await readAs( viewer ) ).status, 200 );
	assert.equal( ( await readAs( viewer, "shop" ) ).status, 200 );
	// A token in the request wins, so a source can still be read without the remembered one.
	assert.equal( ( await readAs( viewer, "shop", "Bearer typed-token" ) ).status, 200 );
	assert.deepEqual( calls, [
		{ url: "http://127.0.0.1:3000/api/notifications?", token: "Bearer first-token" },
		{ url: "https://shop.example.com/api/notifications?", token: "Bearer shop-token" },
		{ url: "https://shop.example.com/api/notifications?", token: "Bearer typed-token" },
	] );
} );

test( "a remembered token stays unused for other sign-ins, other accounts and a new address", async ( context ) => {
	const dir                = await tempDataDir( context );
	setEnv( context, "LIVE_SOURCES", JSON.stringify( [ shop ] ) );
	const viewer             = await member( dir );
	const owner              = await member( dir, "owner" );
	await save( viewer, "shop" );
	const { mocked }         = answerReads( context );
	const refused            = [
		await readAs( {}, "shop" ),
		// A page on another site can send the cookie, but not the header that names the account.
		await readAs( { cookie: viewer.cookie }, "shop" ),
		await readAs( { cookie: viewer.cookie, scope: owner.scope }, "shop" ),
		await readAs( await member( dir ), "shop" ),
		await readAs( owner, "shop" ),
		await readAs( viewer ),
	];
	process.env.LIVE_SOURCES = JSON.stringify( [ { ...shop, url: "https://elsewhere.example.com" } ] );
	refused.push( await readAs( viewer, "shop" ) );
	assert.deepEqual( await listed( viewer ), [] );
	for ( const response of refused ) {
		assert.equal( response.status, 401 );
		assert.equal( ( await response.json() ).code, "unauthorized" );
	}
	assert.equal( mocked.mock.callCount(), 0 );
} );

test( "a token its source refuses is not sent again, and an outage does not cost it", async ( context ) => {
	const dir       = await tempDataDir( context );
	const viewer    = await member( dir );
	await save( viewer, FIRST_SOURCE_ID );
	let status      = 503;
	const { calls } = answerReads( context, () => new Response( null, { status } ) );
	assert.equal( ( await readAs( viewer ) ).status, 503 );
	assert.deepEqual( await listed( viewer ), [ FIRST_SOURCE_ID ] );

	status                = 403;
	assert.equal( ( await ( await readAs( viewer ) ).json() ).code, "receiver_403" );
	assert.deepEqual( await listed( viewer ), [] );
	assert.equal( ( await ( await readAs( viewer ) ).json() ).code, "receiver_401" );
	assert.equal( calls.length, 2 );
	const statusForViewer = async () => ( await sourceTokens.GET( request( "GET", viewer ) ) ).json();
	assert.deepEqual( ( await statusForViewer() ).refused, [ FIRST_SOURCE_ID ] );
	await forget( viewer, FIRST_SOURCE_ID );
	assert.deepEqual( ( await statusForViewer() ).refused, [] );
} );

test( "a built-in source reads with its remembered token until its token changes", async ( context ) => {
	const dir        = await tempDataDir( context );
	const viewer     = await member( dir );
	const readToken  = "r".repeat( 32 );
	setEnv( context, "WEBHOOK_BEARER_TOKEN", "u".repeat( 32 ) );
	setEnv( context, "DASHBOARD_BEARER_TOKEN", readToken );
	// Nothing answers there, so an accepted token shows as an unavailable store.
	setEnv( context, "DATABASE_URL", "postgres://127.0.0.1:1/none" );
	context.mock.method( console, "error", () => undefined );
	const { mocked } = answerReads( context );
	await save( viewer, FIRST_SOURCE_ID, readToken );
	assert.equal( ( await readAs( viewer ) ).status, 503 );
	assert.deepEqual( await listed( viewer ), [ FIRST_SOURCE_ID ] );

	// Turning the built-in receiver off must not send its token to an address.
	process.env.WEBHOOK_BEARER_TOKEN = "";
	assert.equal( ( await ( await readAs( viewer ) ).json() ).code, "unauthorized" );
	assert.deepEqual( await listed( viewer ), [] );
	assert.equal( mocked.mock.callCount(), 0 );
	process.env.WEBHOOK_BEARER_TOKEN = "u".repeat( 32 );
	assert.deepEqual( await listed( viewer ), [ FIRST_SOURCE_ID ] );

	process.env.DASHBOARD_BEARER_TOKEN = "n".repeat( 32 );
	assert.equal( ( await ( await readAs( viewer ) ).json() ).code, "receiver_403" );
	assert.deepEqual( await listed( viewer ), [] );
	assert.equal( ( await ( await readAs( viewer ) ).json() ).code, "receiver_401" );
} );

test( "a database that does not answer is an outage, not a missing token", async ( context ) => {
	setEnv( context, "DATA_DIR", "database" );
	setEnv( context, "DATABASE_URL", "" );
	context.mock.method( console, "error", () => undefined );
	const { mocked } = answerReads( context );
	const who        = { cookie: "dashboard_session=some-token", scope: "0123456789abcdef" };
	assert.equal( ( await sourceTokens.GET( request( "GET", who ) ) ).status, 500 );
	assert.equal( ( await save( who, FIRST_SOURCE_ID ) ).status, 500 );
	assert.equal( ( await forget( who, FIRST_SOURCE_ID ) ).status, 500 );
	const read       = await readAs( who );
	assert.equal( read.status, 503 );
	assert.equal( ( await read.json() ).code, "unavailable" );
	assert.equal( mocked.mock.callCount(), 0 );
} );
