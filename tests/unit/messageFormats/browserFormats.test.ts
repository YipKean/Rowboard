import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addGroup } from "@/lib/messageFormats/changes";
import { loadFormats, saveFormats } from "@/features/messageFormats/formatStorage";

const localKey = "general-data-dashboard.message-formats.v1";

// A browser of a dashboard without server storage (DATA_DIR=off).
function fakeBrowser( context: TestContext, answer: () => Promise<Response> ) {
	const values          = new Map( [ [ "general-data-dashboard.workspace-scope.v1", "device" ] ] );
	const before          = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => values.get( key ) ?? null,
			setItem: ( key: string, value: string ) => {
				if ( value.length > 5_000 ) {
					throw new DOMException( "full", "QuotaExceededError" );
				}
				values.set( key, value );
			},
		},
	} );
	context.after( () => before && Object.defineProperty( globalThis, "localStorage", before ) );
	const calls: string[] = [];
	context.mock.method( globalThis, "fetch", async ( _url: string, options: RequestInit ) => {
		calls.push( options.method ?? "GET" );
		return answer();
	} );
	return { values, calls };
}

const names = ( loaded: Awaited<ReturnType<typeof loadFormats>> ) =>
	loaded.document.groups.map( ( { name } ) => name );

test( "without server storage the formats stay in this browser", async ( context ) => {
	const { calls } = fakeBrowser( context, async () => Response.json( { enabled: false } ) );
	const loaded    = await loadFormats();
	assert.deepEqual( [ loaded.place, loaded.readOnly, names( loaded ) ], [ "browser", null, [] ] );
	assert.ok( ( await saveFormats( loaded, addGroup( "a", "Shops" ) ) ).ok );
	// A second tab that still holds the empty list adds to what the first one stored.
	assert.ok( ( await saveFormats( loaded, addGroup( "b", "Bills" ) ) ).ok );
	assert.deepEqual( names( await loadFormats() ), [ "Shops", "Bills" ] );
	assert.ok( !calls.includes( "PUT" ) );
} );

test( "this browser's formats open while the dashboard is offline", async ( context ) => {
	let online   = true;
	fakeBrowser( context, async () => {
		if ( online ) {
			return Response.json( { enabled: false } );
		}
		throw new TypeError( "offline" );
	} );
	await saveFormats( await loadFormats(), addGroup( "a", "Shops" ) );
	online       = false;
	const loaded = await loadFormats();
	assert.deepEqual( [ loaded.place, loaded.readOnly, names( loaded ) ], [ "browser", null, [ "Shops" ] ] );
} );

test( "a full browser and formats from a newer Rowboard are left as they are", async ( context ) => {
	const { values } = fakeBrowser( context, async () => Response.json( { enabled: false } ) );
	const loaded     = await loadFormats();
	const tooMuch    = await saveFormats( loaded, ( current ) => ( {
		...current,
		groups: [
			{
				id: "g1",
				name: "Shops",
				formats: Array.from( { length: 20 }, ( _, n ) => ( {
					id: `f${ n }`,
					wording: "x".repeat( 300 ) + " {amount}",
					from: { sourceId: null, packageName: null },
					direction: "debit",
					currency: "MYR",
					merchant: null,
				} ) ),
			},
		],
	} ) );
	assert.deepEqual( tooMuch, { ok: false, problem: "storage" } );
	values.set( localKey, JSON.stringify( { version: 2, wonders: true } ) );
	assert.equal( ( await loadFormats() ).readOnly, "update" );
	assert.deepEqual( await saveFormats( loaded, addGroup( "a", "Shops" ) ), { ok: false, problem: "update" } );
	assert.equal( values.get( localKey ), JSON.stringify( { version: 2, wonders: true } ) );
} );

test( "an invalid serialized update preserves the previous browser copy", async ( context ) => {
	const { values } = fakeBrowser( context, async () => Response.json( { enabled: false } ) );
	const loaded     = await loadFormats();
	assert.ok( ( await saveFormats( loaded, addGroup( "a", "Shops" ) ) ).ok );
	const before     = values.get( localKey );
	assert.deepEqual( await saveFormats( loaded, addGroup( "b", "x".repeat( 6000 ) ) ), {
		ok: false,
		problem: "failed",
	} );
	assert.equal( values.get( localKey ), before );
} );
