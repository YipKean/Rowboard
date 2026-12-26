import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccountDb } from "@/server/accounts/accountDb.mjs";
import { sessionUser } from "@/server/accounts/sessions";
import { workspaceDatabase } from "@/server/workspaceDatabase";
import { MAX_DATASET_BODY_BYTES } from "@/server/datasetRoute";
import { listDatasets } from "@/server/datasetStore";
import { stockSnapshot } from "../../../support/importedSnapshots";
import type { TestRole } from "../../../support/accounts";
import { cookieFor, tempDataDir } from "../../../support/serverSession";
import * as itemRoute from "@/app/api/datasets/[datasetId]/route";
import * as listRoute from "@/app/api/datasets/route";

const ID   = "import-5f0c1e2a-1b2c-4d3e-8f90-123456789abc";
const body = ( baseRevision = "", stock = 3 ) =>
	JSON.stringify( { baseRevision, snapshot: stockSnapshot( ID, stock ) } );

type Member = { cookie: string; scope?: string };

function send( method: string, member: Member | undefined, content?: BodyInit, type = "application/json" ) {
	const headers: Record<string, string> = { "content-type": type };
	if ( member ) {
		headers.cookie = member.cookie;
		if ( member.scope ) {
			headers[ "X-Workspace-Scope" ] = member.scope;
		}
	}
	return new Request( `http://localhost/api/datasets/${ ID }`, {
		method,
		headers,
		body: content,
		duplex: "half",
	} as RequestInit );
}

function params( datasetId = ID ) {
	return { params: Promise.resolve( { datasetId } ) };
}

async function asRoles( context: TestContext ) {
	const dir = await tempDataDir( context );
	async function member( role: TestRole ) {
		const cookie = await cookieFor( dir, role );
		const scope  = sessionUser( dir, cookie.slice( cookie.indexOf( "=" ) + 1 ) )!.scope;
		return { cookie, scope };
	}
	return {
		dir,
		viewer: await member( "viewer" ),
		editor: await member( "editor" ),
		owner: await member( "owner" ),
	};
}

test( "any member lists and reads datasets; only the owner may write", async ( context ) => {
	const { dir, viewer, editor, owner } = await asRoles( context );
	assert.equal( ( await listRoute.GET( send( "GET", undefined ) ) ).status, 401 );
	const asViewer                       = await listRoute.GET( send( "GET", viewer ) );
	assert.equal( asViewer.status, 200 );
	assert.deepEqual( await asViewer.json(), { enabled: true, canWrite: false, datasets: [] } );
	assert.equal( ( await ( await listRoute.GET( send( "GET", owner ) ) ).json() ).canWrite, true );

	// Wrong content type would be 415 if the body were read before the role check.
	assert.equal( ( await itemRoute.PUT( send( "PUT", undefined, body() ), params() ) ).status, 401 );
	assert.equal( ( await itemRoute.PUT( send( "PUT", viewer, "{}", "text/plain" ), params() ) ).status, 403 );
	assert.equal( ( await itemRoute.PUT( send( "PUT", editor, body() ), params() ) ).status, 403 );
	assert.deepEqual( listDatasets( workspaceDatabase( dir ) ), [] );

	const created      = await itemRoute.PUT( send( "PUT", owner, body() ), params() );
	assert.equal( created.status, 200 );
	const { revision } = await created.json();
	assert.equal( ( await itemRoute.GET( send( "GET", undefined ), params() ) ).status, 401 );
	const read         = await itemRoute.GET( send( "GET", viewer ), params() );
	assert.equal( read.status, 200 );
	assert.equal( read.headers.get( "cache-control" ), "no-store" );
	assert.deepEqual( await read.json(), { revision, snapshot: stockSnapshot( ID ) } );
	assert.deepEqual( await ( await listRoute.GET( send( "GET", viewer ) ) ).json(), {
		enabled: true,
		canWrite: false,
		datasets: [ { id: ID, revision } ],
	} );
} );

test( "dataset requests refuse a missing or mismatched account scope", async ( context ) => {
	const { dir, owner, editor } = await asRoles( context );
	for ( const scope of [ undefined, editor.scope ] ) {
		const switched = { ...owner, scope };
		assert.equal( ( await listRoute.GET( send( "GET", switched ) ) ).status, 403 );
		assert.equal( ( await itemRoute.GET( send( "GET", switched ), params() ) ).status, 403 );
		assert.equal( ( await itemRoute.PUT( send( "PUT", switched, body() ), params() ) ).status, 403 );
	}
	assert.deepEqual( listDatasets( workspaceDatabase( dir ) ), [] );
} );

test( "a stale or repeated create gets 409 with the current revision", async ( context ) => {
	const { owner }    = await asRoles( context );
	const first        = await ( await itemRoute.PUT( send( "PUT", owner, body() ), params() ) ).json();
	const again        = await itemRoute.PUT( send( "PUT", owner, body( "", 5 ) ), params() );
	assert.equal( again.status, 409 );
	assert.deepEqual( await again.json(), { revision: first.revision } );
	const replaced     = await itemRoute.PUT( send( "PUT", owner, body( first.revision, 9 ) ), params() );
	assert.equal( replaced.status, 200 );
	const stale        = await itemRoute.PUT( send( "PUT", owner, body( first.revision, 5 ) ), params() );
	assert.equal( stale.status, 409 );
	const { snapshot } = await ( await itemRoute.GET( send( "GET", owner ), params() ) ).json();
	assert.deepEqual( snapshot, stockSnapshot( ID, 9 ) );
} );

test( "bad IDs, bodies and snapshots are refused", async ( context ) => {
	const { owner } = await asRoles( context );
	assert.equal( ( await itemRoute.GET( send( "GET", owner ), params() ) ).status, 404 );
	assert.equal( ( await itemRoute.GET( send( "GET", owner ), params( "import-../x" ) ) ).status, 404 );
	assert.equal( ( await itemRoute.PUT( send( "PUT", owner, body() ), params( "views" ) ) ).status, 404 );
	assert.equal( ( await itemRoute.PUT( send( "PUT", owner, "{}", "text/plain" ), params() ) ).status, 415 );
	assert.equal( ( await itemRoute.PUT( send( "PUT", owner, "{" ), params() ) ).status, 400 );
	const noBase    = JSON.stringify( { snapshot: stockSnapshot( ID ) } );
	assert.equal( ( await itemRoute.PUT( send( "PUT", owner, noBase ), params() ) ).status, 400 );
	const otherId   = JSON.stringify( { baseRevision: "", snapshot: stockSnapshot( "import-2" ) } );
	assert.equal( ( await itemRoute.PUT( send( "PUT", owner, otherId ), params() ) ).status, 400 );
	const tooLarge  = JSON.stringify( { baseRevision: "", pad: "x".repeat( MAX_DATASET_BODY_BYTES ) } );
	assert.equal( ( await itemRoute.PUT( send( "PUT", owner, tooLarge ), params() ) ).status, 413 );
} );

test( "a session ended or downgraded while the snapshot uploads writes nothing", async ( context ) => {
	const { dir, owner } = await asRoles( context );
	const db             = openAccountDb( dir );
	async function stalled( change: () => unknown ) {
		let finish!: () => void;
		const stream   = new ReadableStream<Uint8Array>( {
			start( controller ) {
				finish = () => {
					controller.enqueue( new TextEncoder().encode( body() ) );
					controller.close();
				};
			},
		} );
		const response = itemRoute.PUT( send( "PUT", owner, stream ), params() );
		change();
		finish();
		return response;
	}
	try {
		const downgraded = await stalled( () =>
			db.prepare( "UPDATE users SET role = 'editor' WHERE username = 'owner1'" ).run()
		);
		assert.equal( downgraded.status, 403 );
		db.prepare( "UPDATE users SET role = 'owner' WHERE username = 'owner1'" ).run();
		const ended      = await stalled( () => db.prepare( "DELETE FROM sessions" ).run() );
		assert.equal( ended.status, 401 );
		assert.deepEqual( listDatasets( workspaceDatabase( dir ) ), [] );
	} finally {
		db.close();
	}
} );

test( "with DATA_DIR=off the list is off and writes are 404", async ( context ) => {
	const original       = process.env.DATA_DIR;
	context.after( () => {
		if ( original === undefined ) {
			delete process.env.DATA_DIR;
		} else {
			process.env.DATA_DIR = original;
		}
	} );
	process.env.DATA_DIR = "off";
	assert.deepEqual( await ( await listRoute.GET( send( "GET", undefined ) ) ).json(), { enabled: false } );
	assert.equal( ( await itemRoute.GET( send( "GET", undefined ), params() ) ).status, 404 );
	assert.equal( ( await itemRoute.PUT( send( "PUT", undefined, body() ), params() ) ).status, 404 );
} );
