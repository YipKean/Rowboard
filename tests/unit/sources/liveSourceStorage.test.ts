import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import { loadLiveSources } from "@/features/sources/liveSourceStorage";

const shop = { id: "shop", label: "Shop phone" };
let stored = new Map<string, string>();

beforeEach( ( context ) => {
	stored         = new Map( [ [ "general-data-dashboard.workspace-scope.v1", "device" ] ] );
	const original = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => stored.get( key ) ?? null,
			setItem: ( key: string, value: string ) => stored.set( key, value ),
			removeItem: ( key: string ) => stored.delete( key ),
		},
	} );
	( context as TestContext ).after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, "localStorage", original );
		} else {
			delete ( globalThis as { localStorage?: unknown } ).localStorage;
		}
	} );
} );

function answer( context: TestContext, respond: () => Response ) {
	context.mock.method( globalThis, "fetch", async () => respond() );
}

test( "the server's list wins and is kept for a server that cannot be read later", async ( context ) => {
	answer( context, () => Response.json( { sources: [ shop ] } ) );
	assert.deepEqual( await loadLiveSources(), { sources: [ shop ], receivedOrder: [] } );
	for ( const respond of [
		() => {
			throw new TypeError( "Failed to fetch" );
		},
		() => Response.json( {}, { status: 401 } ),
		() => Response.json( {}, { status: 500 } ),
		() => new Response( "<html>" ),
		() => Response.json( { sources: [ { id: "Shop phone" } ] } ),
	] ) {
		answer( context, respond );
		assert.deepEqual( await loadLiveSources(), { sources: [ shop ], receivedOrder: [] } );
	}
} );

test( "only a fresh catalogue advertises order for known sources", async ( context ) => {
	answer( context, () => Response.json( { sources: [ shop ], receivedOrder: [ "shop", "unlisted" ] } ) );
	assert.deepEqual( await loadLiveSources(), { sources: [ shop ], receivedOrder: [ "shop" ] } );
	answer( context, () => Response.json( {}, { status: 500 } ) );
	assert.deepEqual( await loadLiveSources(), { sources: [ shop ], receivedOrder: [] } );
} );

test( "an emptied list replaces the kept one", async ( context ) => {
	answer( context, () => Response.json( { sources: [ shop ] } ) );
	await loadLiveSources();
	answer( context, () => Response.json( { sources: [] } ) );
	assert.deepEqual( await loadLiveSources(), { sources: [], receivedOrder: [] } );
	answer( context, () => Response.json( {}, { status: 500 } ) );
	assert.deepEqual( await loadLiveSources(), { sources: [], receivedOrder: [] } );
} );

test( "without a server answer or a kept list there are no extra sources", async ( context ) => {
	answer( context, () => Response.json( {}, { status: 500 } ) );
	assert.deepEqual( await loadLiveSources(), { sources: [], receivedOrder: [] } );
} );
