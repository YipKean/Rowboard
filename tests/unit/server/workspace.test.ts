import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import * as accountsRoute from "@/app/api/accounts/route";
import * as datasetsRoute from "@/app/api/datasets/route";
import * as reviewRoute from "@/app/api/review/route";
import * as sessionRoute from "@/app/api/session/route";
import * as sourceFieldsRoute from "@/app/api/source-fields/route";
import * as sourcesRoute from "@/app/api/sources/route";
import * as viewsRoute from "@/app/api/views/route";
import { currentWorkspace } from "@/server/workspace";

function useSettings( context: TestContext, settings: Record<string, string | undefined> ) {
	const original = Object.keys( settings ).map( ( name ) => [ name, process.env[ name ] ] as const );
	const apply    = ( entries: ( readonly [string, string | undefined] )[] ) => {
		for ( const [ name, value ] of entries ) {
			if ( value === undefined ) {
				delete process.env[ name ];
			} else {
				process.env[ name ] = value;
			}
		}
	};
	apply( Object.entries( settings ) );
	context.after( () => apply( original ) );
}

test( "only DATA_DIR=database uses the database; having one for notifications does not turn accounts on", ( context ) => {
	useSettings( context, { DATA_DIR: "off", DATABASE_URL: "postgres://localhost:1/none" } );
	assert.equal( currentWorkspace(), null );
	process.env.DATA_DIR = "database";
	assert.equal( currentWorkspace()?.importsDir, null );
	assert.equal( currentWorkspace(), currentWorkspace() );
	process.env.DATA_DIR = "/srv/data";
	assert.equal( currentWorkspace()?.importsDir, "/srv/data" );
} );

test( "without its database the workspace stays closed instead of open to everyone", async ( context ) => {
	const logged = context.mock.method( console, "error", () => undefined );
	useSettings( context, { DATA_DIR: "database", DATABASE_URL: undefined } );
	const cookie = { cookie: "dashboard_session=some-token" };
	for ( const route of [ viewsRoute, reviewRoute, sourceFieldsRoute, sourcesRoute, accountsRoute ] ) {
		const response = await route.GET( new Request( "http://localhost/api/test", { headers: cookie } ) );
		assert.equal( response.status, 500 );
		assert.equal( response.headers.get( "cache-control" ), "no-store" );
	}
	const login  = await sessionRoute.POST(
		new Request( "http://localhost/api/session", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify( { username: "owner1", password: "password1234" } ),
		} )
	);
	assert.equal( login.status, 500 );
	assert.match( String( logged.mock.calls[ 0 ].arguments[ 1 ] ), /needs DATABASE_URL/ );

	// Imports are not kept there, so this one has nothing to protect.
	const datasets = await datasetsRoute.GET( new Request( "http://localhost/api/datasets" ) );
	assert.deepEqual( await datasets.json(), { enabled: false } );
} );
