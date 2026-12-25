import assert from "node:assert/strict";
import { test } from "node:test";
import { cookieFor, tempDataDir } from "../../../support/serverSession";
import { openAccountDb } from "@/server/accounts/accountDb.mjs";
import { authorize } from "@/server/accounts/authorize";

function requestWith( cookie?: string ) {
	return new Request( "http://localhost/api/views", cookie ? { headers: { cookie } } : undefined );
}

async function denial( result: ReturnType<typeof authorize> ) {
	assert.ok( "response" in result );
	return { status: result.response.status, body: await result.response.json() };
}

test( "no cookie, an unknown token and an expired session are 401", async ( context ) => {
	const dir    = await tempDataDir( context );
	const cookie = await cookieFor( dir, "owner" );
	assert.deepEqual( ( await denial( authorize( dir, requestWith(), "viewer" ) ) ).status, 401 );
	assert.equal( ( await denial( authorize( dir, requestWith( "dashboard_session=nope" ), "viewer" ) ) ).status, 401 );
	assert.equal( ( await denial( authorize( dir, requestWith( "dashboard_session" ), "viewer" ) ) ).status, 401 );
	assert.equal( ( await denial( authorize( dir, requestWith( "other=1" ), "viewer" ) ) ).status, 401 );
	assert.ok( "user" in authorize( dir, requestWith( cookie ), "viewer" ) );

	const db      = openAccountDb( dir );
	try {
		db.prepare( "UPDATE sessions SET expires_at = ?" ).run( new Date( Date.now() - 1000 ).toISOString() );
	} finally {
		db.close();
	}
	const expired = await denial( authorize( dir, requestWith( cookie ), "viewer" ) );
	assert.deepEqual( expired, {
		status: 401,
		body: { error: "Sign in to use the workspace.", signedIn: false },
	} );
} );

test( "the session cookie is found among other cookies", async ( context ) => {
	const dir    = await tempDataDir( context );
	const cookie = await cookieFor( dir, "editor" );
	const result = authorize( dir, requestWith( `theme=dark; ${ cookie }; other=1` ), "editor" );
	assert.ok( "user" in result );
	assert.equal( result.user.username, "editor1" );
	assert.equal( result.user.role, "editor" );
} );

test( "a role below the minimum is 403 and signed in; roles at or above pass", async ( context ) => {
	const dir    = await tempDataDir( context );
	const viewer = requestWith( await cookieFor( dir, "viewer" ) );
	const editor = requestWith( await cookieFor( dir, "editor" ) );
	const owner  = requestWith( await cookieFor( dir, "owner" ) );
	assert.ok( "user" in authorize( dir, viewer, "viewer" ) );
	assert.deepEqual( await denial( authorize( dir, viewer, "editor" ) ), {
		status: 403,
		body: { error: "Your role cannot save changes to the workspace.", signedIn: true },
	} );
	assert.equal( ( await denial( authorize( dir, viewer, "owner" ) ) ).status, 403 );
	assert.ok( "user" in authorize( dir, editor, "viewer" ) );
	assert.ok( "user" in authorize( dir, editor, "editor" ) );
	assert.equal( ( await denial( authorize( dir, editor, "owner" ) ) ).status, 403 );
	assert.ok( "user" in authorize( dir, owner, "owner" ) );
	assert.ok( "user" in authorize( dir, owner, "editor" ) );
} );
