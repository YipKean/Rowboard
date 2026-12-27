import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type pg from "pg";
import { needsRacePostgres, raceSchema } from "../../support/racePostgres";
import { sessionOf } from "../../support/serverSession";
import * as formatRoute from "@/app/api/message-formats/route";
import { EMPTY_FORMATS } from "@/lib/messageFormats/document";
import * as reviewRoute from "@/app/api/review/route";
import * as sourceFieldsRoute from "@/app/api/source-fields/route";
import * as viewsRoute from "@/app/api/views/route";
import { defaultDashboardConfig } from "@/lib/dashboard/contracts";
import { emptyState } from "@/lib/review/state";
import { createOwner } from "@/server/accounts/accountPg.mjs";
import { SESSION_COOKIE } from "@/server/accounts/sessionCookie";
import { postgresDatabase } from "@/server/postgresDatabase";
import { currentWorkspace, type Workspace } from "@/server/workspace";
import { workspacePg } from "@/server/workspacePg.mjs";

// A save that waits for another one while its account loses the right to save. Needs several connections,
// so the one-connection engine of the other tests cannot run it.

const dataset = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" as const } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

function _views( name: string ) {
	const config = defaultDashboardConfig( [ dataset ] );
	return { ...config, views: config.views.map( ( view ) => ( { ...view, name } ) ) };
}

function _review( name: string ) {
	return { ...emptyState(), lookups: [ { id: "lookup-a", name, values: [] } ] };
}

const DOCUMENTS = [
	{ name: "views", key: "config", route: viewsRoute, value: _views },
	{ name: "review", key: "review", route: reviewRoute, value: _review },
	{
		name: "message-formats",
		key: "formats",
		route: formatRoute,
		value: ( name: string ) => ( { ...EMPTY_FORMATS, groups: [ { id: "group1", name, formats: [] } ] } ),
	},
];
type Document   = ( typeof DOCUMENTS )[number];
type Member     = { username: string; createdAt: string; token: string };

let schema: Awaited<ReturnType<typeof raceSchema>>;
let workspace: Workspace;
let holder: pg.Client;
let members    = 0;
const settings = { DATA_DIR: process.env.DATA_DIR, DATABASE_URL: process.env.DATABASE_URL };

async function _member( role = "editor" ): Promise<Member> {
	const username = `member${ ++members }`;
	const created  = await workspace.accounts.create( username, "password1234", role );
	assert.ok( created.ok );
	const session  = sessionOf( await workspace.login( username, "password1234", `203.0.113.${ members }` ) );
	return { username, createdAt: created.account.createdAt, token: session.token };
}

function _request( member: Member, method: string, body?: unknown, headers: Record<string, string> = {} ) {
	return new Request( "http://localhost/api/test", {
		method,
		headers: {
			"content-type": "application/json",
			cookie: `${ SESSION_COOKIE }=${ member.token }`,
			...headers,
		},
		body: body === undefined ? undefined : JSON.stringify( body ),
	} );
}

function _save( document: Document, member: Member, baseRevision: string, name: string ) {
	return document.route.PUT(
		_request( member, "PUT", { baseRevision, [ document.key ]: document.value( name ) } )
	);
}

async function _stored( name: string ) {
	return (
		await holder.query( "SELECT name, revision, value FROM workspace_documents WHERE name = $1", [ name ] )
	).rows;
}

// Each way an account loses the right to save, with the status the waiting save must get.
const REVOCATIONS: Record<string, { status: number; run: ( member: Member ) => Promise<unknown> }> = {
	demotion: {
		status: 403,
		run: ( { username, createdAt } ) => workspace.accounts.setRole( username, "viewer", createdAt ),
	},
	"password reset": {
		status: 401,
		run: ( { username, createdAt } ) =>
			workspace.accounts.resetPassword( username, "another-password", createdAt ),
	},
	deletion: {
		status: 401,
		run: ( { username, createdAt } ) => workspace.accounts.remove( username, createdAt ),
	},
	logout: { status: 401, run: ( { token } ) => workspace.logout( token ) },
	expiry: { status: 401, run: () => new Promise( ( resolve ) => setTimeout( resolve, 900 ) ) },
};

before( async () => {
	if ( needsRacePostgres ) {
		return;
	}
	schema                   = await raceSchema();
	process.env.DATA_DIR     = "database";
	process.env.DATABASE_URL = schema.url;
	workspace                = currentWorkspace()!;
	assert.ok( ( await createOwner( workspacePg( postgresDatabase( schema.url ) ), "owner1", "password1234" ) ).ok );
	holder                   = await schema.connect();
} );

after( async () => {
	if ( needsRacePostgres ) {
		return;
	}
	await holder.end();
	await schema.drop();
	for ( const [ name, value ] of Object.entries( settings ) ) {
		if ( value === undefined ) {
			delete process.env[ name ];
		} else {
			process.env[ name ] = value;
		}
	}
} );

for ( const document of DOCUMENTS ) {
	for ( const [ revocation, { status, run } ] of Object.entries( REVOCATIONS ) ) {
		for ( const first of [ true, false ] ) {
			const title = `${ revocation } stops a waiting ${ first ? "first save" : "save" } of the ${ document.name }`;
			test( title, { skip: needsRacePostgres }, async () => {
				await holder.query( "DELETE FROM workspace_documents" );
				const member = await _member();
				let base     = "";
				if ( !first ) {
					const saved = await _save( document, member, "", "Before" );
					assert.equal( saved.status, 200 );
					base        = ( await saved.json() ).revision;
				}
				const before = await _stored( document.name );
				if ( revocation === "expiry" ) {
					await holder.query(
						`UPDATE sessions SET expires_at = now() + interval '600 milliseconds'
						WHERE user_id = ( SELECT id FROM users WHERE username = $1 )`,
						[ member.username ]
					);
				}
				await holder.query( "BEGIN" );
				let pending;
				try {
					// The first save waits on a row somebody else is still inserting, later ones on the row itself.
					await holder.query(
						first
							? `INSERT INTO workspace_documents ( id, name, revision, value, updated_at )
								VALUES ( gen_random_uuid(), $1, 'held', '{}', now() )`
							: "SELECT 1 FROM workspace_documents WHERE name = $1 FOR UPDATE",
						[ document.name ]
					);
					pending = _save( document, member, base, "After" );
					await schema.waiting();
					// Finishes while the save still waits: revoking never queues behind it.
					await run( member );
				} finally {
					await holder.query( "ROLLBACK" );
				}
				assert.equal( ( await pending ).status, status );
				assert.deepEqual( await _stored( document.name ), before );
				assert.equal( ( await _save( document, member, base, "Again" ) ).status, status );
				assert.deepEqual( await _stored( document.name ), before );
			} );
		}
	}
}

test( "a removed viewer's waiting source fields are not added", { skip: needsRacePostgres }, async () => {
	await holder.query( "DELETE FROM workspace_documents" );
	const member  = await _member( "viewer" );
	const post    = ( id: string ) =>
		sourceFieldsRoute.POST(
			_request( member, "POST", {
				datasetId: "notifications",
				fields: [ { id: `@${ id }`, path: [ id ], label: id, type: "text" } ],
			} )
		);
	assert.equal( ( await post( "a" ) ).status, 200 );
	const before  = await _stored( "source-fields" );
	await holder.query( "BEGIN" );
	await holder.query( "SELECT 1 FROM workspace_documents FOR UPDATE" );
	const pending = post( "b" );
	await schema.waiting();
	await workspace.accounts.remove( member.username, member.createdAt );
	await holder.query( "ROLLBACK" );
	assert.equal( ( await pending ).status, 401 );
	assert.deepEqual( await _stored( "source-fields" ), before );
} );

test(
	"a save that has checked its account finishes before the demotion does",
	{ skip: needsRacePostgres },
	async () => {
		await holder.query( "DELETE FROM workspace_documents" );
		const document = DOCUMENTS[ 0 ];
		const member   = await _member();
		// Stands in for a save between its account check and its commit.
		await holder.query( "BEGIN" );
		await holder.query( "SELECT 1 FROM users WHERE username = $1 FOR SHARE", [ member.username ] );
		const demotion = workspace.accounts.setRole( member.username, "viewer", member.createdAt );
		await schema.waiting();
		await holder.query( "COMMIT" );
		assert.deepEqual( await demotion, { ok: true } );
		assert.equal( ( await _save( document, member, "", "After" ) ).status, 403 );
		assert.deepEqual( await _stored( document.name ), [] );
	}
);

test( "of saves sent together from one revision, one is kept", { skip: needsRacePostgres }, async () => {
	await holder.query( "DELETE FROM workspace_documents" );
	const document = DOCUMENTS[ 1 ];
	const editors  = [ await _member(), await _member(), await _member() ];
	let base       = "";
	for ( let round = 0; round < 3; round++ ) {
		const answers = await Promise.all(
			editors.map( ( editor, index ) => _save( document, editor, base, `Round ${ round }.${ index }` ) )
		);
		assert.deepEqual( answers.map( ( answer ) => answer.status ).sort(), [ 200, 409, 409 ] );
		base          = ( await answers.find( ( answer ) => answer.ok )!.json() ).revision;
		assert.equal( ( await _stored( document.name ) )[ 0 ].revision, base );
	}
} );

test(
	"an editor of another account cannot save through a switched browser",
	{ skip: needsRacePostgres },
	async () => {
		await holder.query( "DELETE FROM workspace_documents" );
		const member   = await _member();
		const response = await viewsRoute.PUT(
			_request(
				member,
				"PUT",
				{ baseRevision: "", config: _views( "After" ) },
				{ "X-Workspace-Scope": "0".repeat( 16 ) }
			)
		);
		assert.equal( response.status, 403 );
		assert.deepEqual( await _stored( "views" ), [] );
	}
);
