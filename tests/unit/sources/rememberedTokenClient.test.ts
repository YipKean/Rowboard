import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
	forgetSourceToken,
	listRememberedSources,
	rememberSourceToken,
} from "@/features/sources/rememberedTokenClient";

const scope = "0123456789abcdef";

// Set before the first use, because a page fixes its account once.
Object.defineProperty( globalThis, "localStorage", {
	configurable: true,
	value: {
		getItem: ( key: string ) =>
			key === "general-data-dashboard.workspace-scope.v1" ? `account:${ scope }` : null,
	},
} );

function answer( context: TestContext, respond: () => Response ) {
	return context.mock.method( globalThis, "fetch", async ( _url: string, _options: RequestInit ) => respond() );
}

const offline = () => {
	throw new TypeError( "Failed to fetch" );
};

test( "the list tells sources, no account and no answer apart", async ( context ) => {
	for ( const [ respond, expected ] of [
		[ () => Response.json( { enabled: true, sources: [ "shop" ] } ), { sources: [ "shop" ], refused: [] } ],
		[
			() => Response.json( { enabled: true, sources: [], refused: [ "shop" ] } ),
			{ sources: [], refused: [ "shop" ] },
		],
		[ () => Response.json( { enabled: true, sources: [], refused: [ 5 ] } ), null ],
		[ () => Response.json( { enabled: true, sources: [], refused: null } ), null ],
		[ () => Response.json( { enabled: false } ), "off" ],
		[ () => Response.json( {}, { status: 401 } ), "off" ],
		[ () => Response.json( {}, { status: 403 } ), "off" ],
		[ () => Response.json( {}, { status: 500 } ), null ],
		[ () => Response.json( { enabled: true, sources: [ 5 ] } ), null ],
		[ () => new Response( "<html>" ), null ],
		[ offline, null ],
	] as const ) {
		answer( context, respond );
		assert.deepEqual( await listRememberedSources(), expected );
	}
} );

test( "saving sends the token in the body with the page's account, never in the address", async ( context ) => {
	const mocked           = answer( context, () => Response.json( { ok: true } ) );
	assert.equal( await rememberSourceToken( "shop", "synthetic-token" ), "saved" );
	const [ url, options ] = mocked.mock.calls[ 0 ].arguments as unknown as [string, RequestInit];
	assert.equal( url, "/api/source-tokens" );
	assert.equal( options.method, "PUT" );
	assert.deepEqual( options.headers, { "X-Workspace-Scope": scope, "Content-Type": "application/json" } );
	assert.deepEqual( JSON.parse( String( options.body ) ), { sourceId: "shop", token: "synthetic-token" } );
	answer( context, () => Response.json( {}, { status: 401 } ) );
	assert.equal( await rememberSourceToken( "shop", "synthetic-token" ), "signedOut" );
	answer( context, () => Response.json( {}, { status: 500 } ) );
	assert.equal( await rememberSourceToken( "shop", "synthetic-token" ), "failed" );
	answer( context, offline );
	assert.equal( await rememberSourceToken( "shop", "synthetic-token" ), "failed" );
} );

test( "forgetting counts as done once the sign-in is over, but not when nobody answered", async ( context ) => {
	for ( const [ respond, expected ] of [
		[ () => Response.json( { ok: true } ), true ],
		[ () => Response.json( {}, { status: 401 } ), true ],
		[ () => Response.json( {}, { status: 403 } ), false ],
		[ () => Response.json( {}, { status: 500 } ), false ],
		[ offline, false ],
	] as const ) {
		answer( context, respond );
		assert.equal( await forgetSourceToken( "shop" ), expected );
	}
} );
