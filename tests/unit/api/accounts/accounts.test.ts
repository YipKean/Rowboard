import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccountDb } from "@/server/accounts/accountDb.mjs";
import { login } from "@/server/accounts/sessions";
import { cookieFor, sessionOf, tempDataDir } from "../../../support/serverSession";
import * as viewsRoute from "@/app/api/views/route";
import * as accountRoute from "@/app/api/accounts/[username]/route";
import * as accountsRoute from "@/app/api/accounts/route";

const newAccount = JSON.stringify( { username: "editor2", password: "password1234", role: "editor" } );

function send( method: string, cookie: string | undefined, body?: BodyInit, type = "application/json" ) {
	const headers: Record<string, string> = { "content-type": type };
	if ( cookie ) {
		headers.cookie = cookie;
	}
	return new Request( "http://localhost/api/accounts", {
		method,
		headers,
		body,
		duplex: "half",
	} as RequestInit );
}

function forAccount( username: string ) {
	return { params: Promise.resolve( { username } ) };
}

async function asRoles( context: TestContext ) {
	const dir = await tempDataDir( context );
	return {
		dir,
		viewer: await cookieFor( dir, "viewer" ),
		editor: await cookieFor( dir, "editor" ),
		owner: await cookieFor( dir, "owner" ),
	};
}

async function memberRequest( owner: string, username: string, body?: string ) {
	const response                                            = await accountsRoute.GET( send( "GET", owner ) );
	const accounts: { username: string; createdAt: string }[] = ( await response.json() ).accounts;
	const createdAt                                           = accounts.find( ( account ) => account.username === username )?.createdAt ?? "missing";
	return new Request(
		"http://localhost/api/accounts/" + username + "?createdAt=" + encodeURIComponent( createdAt ),
		{
			method: body ? "PATCH" : "DELETE",
			headers: { cookie: owner, "content-type": "application/json" },
			body,
		}
	);
}

async function listed( owner: string ) {
	const response = await accountsRoute.GET( send( "GET", owner ) );
	assert.equal( response.status, 200 );
	return ( ( await response.json() ).accounts as { username: string; role: string }[] ).map(
		( { username, role } ) => `${ username }:${ role }`
	);
}

test( "only the owner reaches the account routes; the check comes before the body", async ( context ) => {
	const { viewer, editor, owner } = await asRoles( context );
	const calls                     = [
		( cookie?: string ) => accountsRoute.GET( send( "GET", cookie ) ),
		( cookie?: string ) => accountsRoute.POST( send( "POST", cookie, "{}", "text/plain" ) ),
		( cookie?: string ) => accountsRoute.POST( send( "POST", cookie, newAccount ) ),
		( cookie?: string ) =>
			accountRoute.PATCH( send( "PATCH", cookie, "{}", "text/plain" ), forAccount( "editor1" ) ),
		( cookie?: string ) =>
			accountRoute.PATCH( send( "PATCH", cookie, '{"role":"viewer"}' ), forAccount( "editor1" ) ),
		( cookie?: string ) => accountRoute.DELETE( send( "DELETE", cookie ), forAccount( "editor1" ) ),
	];
	for ( const call of calls ) {
		const anonymous = await call();
		assert.equal( anonymous.status, 401 );
		assert.equal( anonymous.headers.get( "cache-control" ), "no-store" );
		assert.equal( ( await call( "dashboard_session=expired" ) ).status, 401 );
		assert.equal( ( await call( viewer ) ).status, 403 );
		assert.equal( ( await call( editor ) ).status, 403 );
	}
	assert.deepEqual( await listed( owner ), [ "viewer1:viewer", "editor1:editor", "owner1:owner" ] );
} );

test( "the owner adds an account, which can sign in at once; refusals carry a code", async ( context ) => {
	const { dir, owner } = await asRoles( context );
	const created        = await accountsRoute.POST( send( "POST", owner, newAccount ) );
	assert.equal( created.status, 201 );
	const { account }    = await created.json();
	assert.deepEqual( Object.keys( account ).sort(), [ "createdAt", "role", "username" ] );
	assert.deepEqual( [ account.username, account.role ], [ "editor2", "editor" ] );
	assert.equal( sessionOf( await login( dir, "editor2", "password1234" ) ).user.role, "editor" );

	const taken = await accountsRoute.POST( send( "POST", owner, newAccount ) );
	assert.equal( taken.status, 409 );
	assert.equal( ( await taken.json() ).code, "taken" );
	const cases = [
		[ { username: "editor3", password: "password1234", role: "owner" }, "role" ],
		[ { username: "e", password: "password1234", role: "viewer" }, "username" ],
		[ { username: "editor3", password: "short", role: "viewer" }, "password" ],
		[ null, "username" ],
	] as const;
	for ( const [ body, code ] of cases ) {
		const refused = await accountsRoute.POST( send( "POST", owner, JSON.stringify( body ) ) );
		assert.equal( refused.status, 400 );
		assert.equal( ( await refused.json() ).code, code );
	}
	assert.equal( ( await accountsRoute.POST( send( "POST", owner, "{}", "text/plain" ) ) ).status, 415 );
	assert.equal( ( await accountsRoute.POST( send( "POST", owner, "not json" ) ) ).status, 400 );
	assert.equal( ( await listed( owner ) ).length, 4 );
} );

test( "a role change applies to the account's next request", async ( context ) => {
	const { editor, owner } = await asRoles( context );
	assert.equal( ( await viewsRoute.PUT( send( "PUT", editor, "{}" ) ) ).status, 400 );

	const changed = await accountRoute.PATCH(
		await memberRequest( owner, "editor1", '{"role":"viewer"}' ),
		forAccount( "editor1" )
	);
	assert.equal( changed.status, 200 );
	assert.equal( ( await viewsRoute.PUT( send( "PUT", editor, "{}" ) ) ).status, 403 );
	assert.equal( ( await viewsRoute.GET( send( "GET", editor ) ) ).status, 200 );
	assert.ok( ( await listed( owner ) ).includes( "editor1:viewer" ) );
} );

test( "a password reset ends the account's sessions; the owner's own account is out of reach", async ( context ) => {
	const { dir, viewer, owner } = await asRoles( context );
	const reset                  = await accountRoute.PATCH(
		await memberRequest( owner, "viewer1", '{"password":"new-password-99"}' ),
		forAccount( "viewer1" )
	);
	assert.equal( reset.status, 200 );
	assert.equal( ( await viewsRoute.GET( send( "GET", viewer ) ) ).status, 401 );
	assert.equal( sessionOf( await login( dir, "viewer1", "new-password-99" ) ).user.username, "viewer1" );

	for ( const body of [ '{"password":"new-password-99"}', '{"role":"viewer"}' ] ) {
		const refused = await accountRoute.PATCH(
			await memberRequest( owner, "owner1", body ),
			forAccount( "owner1" )
		);
		assert.equal( refused.status, 404 );
		assert.equal( ( await refused.json() ).code, "missing" );
	}
	assert.equal(
		( await accountRoute.DELETE( await memberRequest( owner, "owner1" ), forAccount( "owner1" ) ) ).status,
		404
	);
	assert.equal( ( await viewsRoute.GET( send( "GET", owner ) ) ).status, 200 );

	for ( const body of [ "{}", '{"role":"viewer","password":"new-password-99"}' ] ) {
		const both = await accountRoute.PATCH(
			await memberRequest( owner, "viewer1", body ),
			forAccount( "viewer1" )
		);
		assert.equal( both.status, 400 );
	}
	const weak = await accountRoute.PATCH(
		await memberRequest( owner, "viewer1", '{"password":"short"}' ),
		forAccount( "viewer1" )
	);
	assert.equal( ( await weak.json() ).code, "password" );
} );

test( "removing an account signs it out; unknown and malformed names are 404", async ( context ) => {
	const { viewer, owner } = await asRoles( context );
	assert.equal(
		( await accountRoute.DELETE( await memberRequest( owner, "viewer1" ), forAccount( "viewer1" ) ) ).status,
		200
	);
	assert.equal( ( await viewsRoute.GET( send( "GET", viewer ) ) ).status, 401 );
	assert.deepEqual( await listed( owner ), [ "editor1:editor", "owner1:owner" ] );
	for ( const bad of [ "viewer1", "nobody", "", "..", "a b", "x".repeat( 65 ) ] ) {
		assert.equal(
			( await accountRoute.DELETE( await memberRequest( owner, bad ), forAccount( bad ) ) ).status,
			404
		);
	}
} );

test( "a member change requires the creation time from the account list", async ( context ) => {
	const { owner } = await asRoles( context );
	const target    = forAccount( "editor1" );
	assert.equal( ( await accountRoute.DELETE( send( "DELETE", owner ), target ) ).status, 400 );
	assert.equal( ( await accountRoute.PATCH( send( "PATCH", owner, '{"role":"viewer"}' ), target ) ).status, 400 );
	assert.ok( ( await listed( owner ) ).includes( "editor1:editor" ) );
} );

// Starts a POST whose body arrives only after `change` ran; the route has passed its first check by then.
function _stalledPost( cookie: string, change: () => unknown ) {
	let finish!: ( text: string ) => void;
	const stream   = new ReadableStream<Uint8Array>( {
		start( controller ) {
			finish = ( text ) => {
				controller.enqueue( new TextEncoder().encode( text ) );
				controller.close();
			};
		},
	} );
	const response = accountsRoute.POST( send( "POST", cookie, stream ) );
	change();
	finish( newAccount );
	return response;
}

test( "an owner session ended while the body uploads creates nothing", async ( context ) => {
	const { dir, owner } = await asRoles( context );
	const db             = openAccountDb( dir );
	try {
		const refused = await _stalledPost( owner, () => db.prepare( "DELETE FROM sessions" ).run() );
		assert.equal( refused.status, 401 );
		const found   = db.prepare( "SELECT 1 AS found FROM users WHERE username = 'editor2'" ).get();
		assert.equal( found, undefined );
	} finally {
		db.close();
	}
} );

test( "with DATA_DIR=off the account routes are 404", async ( context ) => {
	const original       = process.env.DATA_DIR;
	context.after( () => {
		if ( original === undefined ) {
			delete process.env.DATA_DIR;
		} else {
			process.env.DATA_DIR = original;
		}
	} );
	process.env.DATA_DIR = "off";
	assert.equal( ( await accountsRoute.GET( send( "GET", undefined ) ) ).status, 404 );
	assert.equal( ( await accountsRoute.POST( send( "POST", undefined, newAccount ) ) ).status, 404 );
	const patched        = await accountRoute.PATCH(
		send( "PATCH", undefined, '{"role":"viewer"}' ),
		forAccount( "editor1" )
	);
	assert.equal( patched.status, 404 );
	assert.equal( ( await accountRoute.DELETE( send( "DELETE", undefined ), forAccount( "editor1" ) ) ).status, 404 );
} );
