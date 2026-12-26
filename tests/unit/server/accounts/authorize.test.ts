import assert from "node:assert/strict";
import { test } from "node:test";
import { cookieFor, tempDataDir } from "../../../support/serverSession";
import { openAccountDb } from "@/server/accounts/accountDb.mjs";
import { authorize, saveAuthorized } from "@/server/accounts/authorize";
import type { AccountRole } from "@/server/accounts/accountDb.mjs";
import { fileWorkspace, type Workspace } from "@/server/workspace";

function requestWith( cookie?: string ) {
	return new Request( "http://localhost/api/views", cookie ? { headers: { cookie } } : undefined );
}

async function denial( pending: ReturnType<typeof authorize> ) {
	const result = await pending;
	assert.ok( "response" in result );
	return { status: result.response.status, body: await result.response.json() };
}

test( "no cookie, an unknown token and an expired session are 401", async ( context ) => {
	const dir    = await tempDataDir( context );
	const cookie = await cookieFor( dir, "owner" );
	assert.deepEqual( ( await denial( authorize( fileWorkspace( dir ), requestWith(), "viewer" ) ) ).status, 401 );
	assert.equal(
		( await denial( authorize( fileWorkspace( dir ), requestWith( "dashboard_session=nope" ), "viewer" ) ) ).status,
		401
	);
	assert.equal(
		( await denial( authorize( fileWorkspace( dir ), requestWith( "dashboard_session" ), "viewer" ) ) ).status,
		401
	);
	assert.equal( ( await denial( authorize( fileWorkspace( dir ), requestWith( "other=1" ), "viewer" ) ) ).status, 401 );
	assert.ok( "user" in ( await authorize( fileWorkspace( dir ), requestWith( cookie ), "viewer" ) ) );

	const db      = openAccountDb( dir );
	try {
		db.prepare( "UPDATE sessions SET expires_at = ?" ).run( new Date( Date.now() - 1000 ).toISOString() );
	} finally {
		db.close();
	}
	const expired = await denial( authorize( fileWorkspace( dir ), requestWith( cookie ), "viewer" ) );
	assert.deepEqual( expired, {
		status: 401,
		body: { error: "Sign in to use the workspace.", signedIn: false },
	} );
} );

test( "the session cookie is found among other cookies", async ( context ) => {
	const dir    = await tempDataDir( context );
	const cookie = await cookieFor( dir, "editor" );
	const result = await authorize(
		fileWorkspace( dir ),
		requestWith( `theme=dark; ${ cookie }; other=1` ),
		"editor"
	);
	assert.ok( "user" in result );
	assert.equal( result.user.username, "editor1" );
	assert.equal( result.user.role, "editor" );
} );

test( "a role that is not one of the three is refused everywhere", async ( context ) => {
	const workspace = fileWorkspace( await tempDataDir( context ) );
	for ( const role of [
		"admin",
		"Owner",
		" owner",
		"",
		"constructor",
		"__proto__",
		undefined,
		null,
		3,
		[ "owner" ],
	] ) {
		const user = { id: 1, username: "someone", role: role as AccountRole, scope: "0".repeat( 16 ) };
		const odd  = {
			...workspace,
			sessionUser: async () => user,
			save: async ( _token, check, work ) => {
				check( user );
				return work( workspace.documents );
			},
		} as Workspace;
		for ( const minimum of [ "viewer", "editor", "owner" ] as const ) {
			assert.equal( ( await denial( authorize( odd, requestWith(), minimum ) ) ).status, 403 );
			const saved = await saveAuthorized( odd, requestWith(), minimum, async () => assert.fail( "saved" ) );
			assert.equal( "response" in saved && saved.response.status, 403 );
		}
	}
} );

test( "in a folder too, a save waiting for its turn is dropped when its session ends", async ( context ) => {
	const dir       = await tempDataDir( context );
	const workspace = fileWorkspace( dir );
	const cookie    = await cookieFor( dir, "editor" );
	const saved     = await saveAuthorized( workspace, requestWith( cookie ), "editor", async ( documents ) => {
		assert.ok( await documents.replace( "views", "", "first" ) );
		await workspace.logout( cookie.split( "=" )[ 1 ] );
		return documents.replace( "review", "", "second" );
	} );
	assert.equal( "response" in saved && saved.response.status, 401 );
	assert.equal( await workspace.documents.read( "views" ), "first" );
	assert.equal( await workspace.documents.read( "review" ), "" );
	assert.ok( await workspace.documents.replace( "review", "", "later" ) );
} );

test( "a role below the minimum is 403 and signed in; roles at or above pass", async ( context ) => {
	const dir    = await tempDataDir( context );
	const viewer = requestWith( await cookieFor( dir, "viewer" ) );
	const editor = requestWith( await cookieFor( dir, "editor" ) );
	const owner  = requestWith( await cookieFor( dir, "owner" ) );
	assert.ok( "user" in ( await authorize( fileWorkspace( dir ), viewer, "viewer" ) ) );
	assert.deepEqual( await denial( authorize( fileWorkspace( dir ), viewer, "editor" ) ), {
		status: 403,
		body: { error: "Your role cannot save changes to the workspace.", signedIn: true },
	} );
	assert.equal( ( await denial( authorize( fileWorkspace( dir ), viewer, "owner" ) ) ).status, 403 );
	assert.ok( "user" in ( await authorize( fileWorkspace( dir ), editor, "viewer" ) ) );
	assert.ok( "user" in ( await authorize( fileWorkspace( dir ), editor, "editor" ) ) );
	assert.equal( ( await denial( authorize( fileWorkspace( dir ), editor, "owner" ) ) ).status, 403 );
	assert.ok( "user" in ( await authorize( fileWorkspace( dir ), owner, "owner" ) ) );
	assert.ok( "user" in ( await authorize( fileWorkspace( dir ), owner, "editor" ) ) );
} );
