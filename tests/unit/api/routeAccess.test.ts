import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { defaultDashboardConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { EMPTY_FORMATS } from "@/lib/messageFormats/document";
import { openAccountDb } from "@/server/accounts/accountDb.mjs";
import { cookieFor, tempDataDir } from "../../support/serverSession";
import * as builtInFormatsRoute from "@/app/api/message-formats/built-in/route";
import * as formatsRoute from "@/app/api/message-formats/route";
import * as reviewRoute from "@/app/api/review/route";
import * as sourceFieldsRoute from "@/app/api/source-fields/route";
import * as viewsRoute from "@/app/api/views/route";

const dataset: DatasetDefinition = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};
const viewsBody                  = JSON.stringify( { baseRevision: "", config: defaultDashboardConfig( [ dataset ] ) } );
const reviewBody                 = JSON.stringify( {
	baseRevision: "",
	review: {
		version: 1,
		revision: 1,
		lookups: [],
		fields: [],
		annotations: {},
		dismissals: {},
		recordStatuses: {},
	},
} );
const fieldsBody                 = JSON.stringify( {
	datasetId: "notifications",
	fields: [ { id: "@a", path: [ "a" ], label: "A", type: "text" } ],
} );

const formatsBody = JSON.stringify( { baseRevision: "", formats: EMPTY_FORMATS } );

function send( method: string, cookie: string | undefined, body?: BodyInit, type = "application/json" ) {
	const headers: Record<string, string> = { "content-type": type };
	if ( cookie ) {
		headers.cookie = cookie;
	}
	return new Request( "http://localhost/api/test", { method, headers, body, duplex: "half" } as RequestInit );
}

async function exists( file: string ) {
	return access( file ).then(
		() => true,
		() => false
	);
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

test( "reads need a signed-in member; any role may read", async ( context ) => {
	const { viewer } = await asRoles( context );
	for ( const route of [ viewsRoute, reviewRoute, sourceFieldsRoute, formatsRoute ] ) {
		const refused = await route.GET( send( "GET", undefined ) );
		assert.equal( refused.status, 401 );
		assert.equal( refused.headers.get( "cache-control" ), "no-store" );
		assert.equal( ( await refused.json() ).signedIn, false );
		assert.equal( ( await route.GET( send( "GET", "dashboard_session=expired" ) ) ).status, 401 );
		const allowed = await route.GET( send( "GET", viewer ) );
		assert.equal( allowed.status, 200 );
		assert.equal( ( await allowed.json() ).enabled, true );
	}
} );

test( "writes need an editor or owner; the check comes before the body is read", async ( context ) => {
	const { dir, viewer, editor, owner } = await asRoles( context );
	const writes                         = [
		{ route: viewsRoute, body: viewsBody, file: "views.json" },
		{ route: reviewRoute, body: reviewBody, file: "review.json" },
		{ route: formatsRoute, body: formatsBody, file: "message-formats.json" },
	];
	for ( const { route, body, file } of writes ) {
		// Wrong content type and an oversized-looking body would be 415 and 413 if the body came first.
		assert.equal( ( await route.PUT( send( "PUT", undefined, body ) ) ).status, 401 );
		assert.equal( ( await route.PUT( send( "PUT", undefined, "{}", "text/plain" ) ) ).status, 401 );
		assert.equal( ( await route.PUT( send( "PUT", viewer, "{}", "text/plain" ) ) ).status, 403 );
		const refused = await route.PUT( send( "PUT", viewer, body ) );
		assert.equal( refused.status, 403 );
		assert.equal( ( await refused.json() ).signedIn, true );
		assert.equal( await exists( path.join( dir, file ) ), false );

		assert.equal( ( await route.PUT( send( "PUT", editor, "{}", "text/plain" ) ) ).status, 415 );
		assert.equal( ( await route.PUT( send( "PUT", editor, "{}" ) ) ).status, 400 );
		const saved        = await route.PUT( send( "PUT", editor, body ) );
		assert.equal( saved.status, 200 );
		const { revision } = await saved.json();

		const second = JSON.parse( body );
		const next   = await route.PUT(
			send( "PUT", owner, JSON.stringify( { ...second, baseRevision: revision } ) )
		);
		assert.equal( next.status, 200 );
		const stale  = await route.PUT( send( "PUT", editor, body ) );
		assert.equal( stale.status, 409 );
	}
} );

test( "any signed-in role may post discovered source fields", async ( context ) => {
	const { dir, viewer } = await asRoles( context );
	assert.equal( ( await sourceFieldsRoute.POST( send( "POST", undefined, fieldsBody ) ) ).status, 401 );
	assert.equal( ( await sourceFieldsRoute.POST( send( "POST", undefined, "{}", "text/plain" ) ) ).status, 401 );
	assert.equal( await exists( path.join( dir, "source-fields.json" ) ), false );
	assert.equal( ( await sourceFieldsRoute.POST( send( "POST", viewer, "{}", "text/plain" ) ) ).status, 415 );
	const posted          = await sourceFieldsRoute.POST( send( "POST", viewer, fieldsBody ) );
	assert.equal( posted.status, 200 );
	assert.ok( ( await readFile( path.join( dir, "source-fields.json" ), "utf8" ) ).includes( "@a" ) );
} );

type Write = { handler: ( request: Request ) => Promise<Response>; method: string; body: string };

// Starts `write` with a body that arrives only after `change` ran. The route has passed its first check
// by the time it waits for the body.
function _stalled( write: Write, cookie: string, change: () => unknown ) {
	let finish!: ( text: string ) => void;
	const stream   = new ReadableStream<Uint8Array>( {
		start( controller ) {
			finish = ( text ) => {
				controller.enqueue( new TextEncoder().encode( text ) );
				controller.close();
			};
		},
	} );
	const response = write.handler( send( write.method, cookie, stream ) );
	change();
	finish( write.body );
	return response;
}

test( "a session ended or downgraded while the body uploads refuses the write", async ( context ) => {
	const { dir, editor } = await asRoles( context );
	const db              = openAccountDb( dir );
	const views           = { handler: viewsRoute.PUT, method: "PUT", body: viewsBody };
	const fields          = { handler: sourceFieldsRoute.POST, method: "POST", body: fieldsBody };
	const setRole         = ( role: string ) =>
		db.prepare( "UPDATE users SET role = ? WHERE username = 'editor1'" ).run( role );
	const endAll          = () => db.prepare( "DELETE FROM sessions" ).run();
	try {
		const downgraded = await _stalled( views, editor, () => setRole( "viewer" ) );
		assert.equal( downgraded.status, 403 );
		setRole( "editor" );
		const ended      = await _stalled( views, editor, endAll );
		assert.equal( ended.status, 401 );
		assert.equal( await exists( path.join( dir, "views.json" ) ), false );
		const posted     = await _stalled( fields, await cookieFor( dir, "viewer" ), endAll );
		assert.equal( posted.status, 401 );
		assert.equal( await exists( path.join( dir, "source-fields.json" ) ), false );
	} finally {
		db.close();
	}
} );

test( "with DATA_DIR=off nothing needs a login", async ( context ) => {
	const original       = process.env.DATA_DIR;
	context.after( () => {
		if ( original === undefined ) {
			delete process.env.DATA_DIR;
		} else {
			process.env.DATA_DIR = original;
		}
	} );
	process.env.DATA_DIR = "off";
	for ( const route of [ viewsRoute, reviewRoute, sourceFieldsRoute, formatsRoute ] ) {
		const read = await route.GET( send( "GET", undefined ) );
		assert.equal( read.status, 200 );
		assert.deepEqual( await read.json(), { enabled: false } );
	}
	assert.equal( ( await viewsRoute.PUT( send( "PUT", undefined, viewsBody ) ) ).status, 404 );
	assert.equal( ( await reviewRoute.PUT( send( "PUT", undefined, reviewBody ) ) ).status, 404 );
	assert.equal( ( await formatsRoute.PUT( send( "PUT", undefined, formatsBody ) ) ).status, 404 );
	assert.equal( ( await sourceFieldsRoute.POST( send( "POST", undefined, fieldsBody ) ) ).status, 404 );
	assert.equal( ( await builtInFormatsRoute.GET( send( "GET", undefined ) ) ).status, 200 );
} );

test( "the built-in formats need a signed-in member and the built-in receiver", async ( context ) => {
	const { viewer }                 = await asRoles( context );
	const names                      = [ "WEBHOOK_BEARER_TOKEN", "NOTIFICATION_RULES" ] as const;
	const original                   = names.map( ( name ) => process.env[ name ] );
	context.after( () =>
		names.forEach( ( name, index ) => {
			if ( original[ index ] === undefined ) {
				delete process.env[ name ];
			} else {
				process.env[ name ] = original[ index ];
			}
		} )
	);
	const sets                       = async () => {
		const response = await builtInFormatsRoute.GET( send( "GET", viewer ) );
		return ( await response.json() ).sets.map( ( set: { id: string } ) => set.id );
	};
	assert.equal( ( await builtInFormatsRoute.GET( send( "GET", undefined ) ) ).status, 401 );
	delete process.env.WEBHOOK_BEARER_TOKEN;
	assert.deepEqual( await sets(), [] );
	process.env.WEBHOOK_BEARER_TOKEN = "w".repeat( 32 );
	assert.deepEqual( await sets(), [ "mae", "ryt", "tng" ] );
	process.env.NOTIFICATION_RULES   = "tng";
	assert.deepEqual( await sets(), [ "tng" ] );
	process.env.NOTIFICATION_RULES   = "off";
	assert.deepEqual( await sets(), [] );
} );
