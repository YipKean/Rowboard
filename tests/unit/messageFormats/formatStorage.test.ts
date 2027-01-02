import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addGroup, removeGroup, switchSet } from "@/lib/messageFormats/changes";
import { EMPTY_FORMATS, type FormatDocument } from "@/lib/messageFormats/document";
import { isDemoVisitor } from "@/lib/session/session";
import { isFormatsEvent, loadFormats, saveFormats } from "@/features/messageFormats/formatStorage";

const scopeKey  = "general-data-dashboard.workspace-scope.v1";
const scope     = "0123456789abcdef";
const serverKey = `general-data-dashboard.message-formats-server.v1@${ scope }`;

type Sent = { baseRevision: string; formats: FormatDocument };

// The page keeps the first scope it reads, so this file is one signed-in browser. The mode without
// accounts is in browserFormats.test.ts.
function fakeBrowser( context: TestContext, answers: ( () => Response | Promise<Response> )[] ) {
	const values             = new Map( [ [ scopeKey, `account:${ scope }` ] ] );
	const sent: Sent[]       = [];
	const headers: Headers[] = [];
	const storage            = {
		getItem: ( key: string ) => values.get( key ) ?? null,
		setItem: ( key: string, value: string ) => void values.set( key, value ),
		removeItem: ( key: string ) => void values.delete( key ),
	};
	const before             = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	Object.defineProperty( globalThis, "localStorage", { configurable: true, value: storage } );
	context.after( () => before && Object.defineProperty( globalThis, "localStorage", before ) );
	context.mock.method( globalThis, "fetch", async ( _url: string, options: RequestInit ) => {
		if ( options.method === "PUT" ) {
			sent.push( JSON.parse( String( options.body ) ) );
			headers.push( new Headers( options.headers ) );
		}
		const answer = answers.shift();
		assert.ok( answer, "one request too many" );
		return answer();
	} );
	return { values, sent, headers };
}

const stored = ( document: FormatDocument, revision: string ) => () =>
	Response.json( { enabled: true, revision, formats: document } );
const shops  = addGroup( "shops", "Shops" )( EMPTY_FORMATS ) as FormatDocument;

function saved( result: Awaited<ReturnType<typeof saveFormats>> ) {
	assert.ok( result.ok, "the save was refused" );
	return result.loaded;
}

test( "a save sends the revision it read, names the account and keeps a copy", async ( context ) => {
	const browser = fakeBrowser( context, [ stored( shops, "r1" ), () => Response.json( { revision: "r2" } ) ] );
	const loaded  = await loadFormats();
	assert.deepEqual( [ loaded.place, loaded.revision, loaded.readOnly ], [ "server", "r1", null ] );
	const after   = saved( await saveFormats( loaded, switchSet( "tng", false ) ) );
	assert.equal( after.revision, "r2" );
	assert.equal( browser.sent[ 0 ].baseRevision, "r1" );
	assert.equal( browser.headers[ 0 ].get( "X-Workspace-Scope" ), scope );
	assert.deepEqual( JSON.parse( browser.values.get( serverKey ) ?? "" ), after.document );
} );

test( "a change that meets a newer copy is made again on that copy", async ( context ) => {
	const newer   = addGroup( "bills", "Bills" )( shops ) as FormatDocument;
	const browser = fakeBrowser( context, [
		() => Response.json( { revision: "r2", formats: newer }, { status: 409 } ),
		() => Response.json( { revision: "r3" } ),
	] );
	const loaded  = { place: "server", document: shops, revision: "r1", readOnly: null } as const;
	const after   = saved( await saveFormats( loaded, addGroup( "parcels", "Parcels" ) ) );
	assert.deepEqual(
		after.document.groups.map( ( { name } ) => name ),
		[ "Shops", "Bills", "Parcels" ]
	);
	assert.deepEqual(
		browser.sent.map( ( { baseRevision } ) => baseRevision ),
		[ "r1", "r2" ]
	);
} );

test( "a change the newer copy no longer allows is not sent", async ( context ) => {
	const newer   = removeGroup( shops.groups[ 0 ] )( shops ) as FormatDocument;
	const browser = fakeBrowser( context, [
		() => Response.json( { revision: "r2", formats: newer }, { status: 409 } ),
	] );
	const loaded  = { place: "server", document: shops, revision: "r1", readOnly: null } as const;
	const rename  = ( current: FormatDocument ) =>
		current.groups.length ? { ...current } : ( "groupGone" as const );
	assert.deepEqual( await saveFormats( loaded, rename ), { ok: false, problem: "groupGone" } );
	assert.equal( browser.sent.length, 1 );
} );

test( "each refusal keeps its own reason", async ( context ) => {
	const loaded = { place: "server", document: shops, revision: "r1", readOnly: null } as const;
	const change = switchSet( "tng", false );
	fakeBrowser( context, [
		() => Response.json( {}, { status: 401 } ),
		() => Response.json( {}, { status: 403 } ),
		() => Response.json( {}, { status: 500 } ),
		() => Response.json( { updateRequired: true }, { status: 409 } ),
		() => Promise.reject( new TypeError( "offline" ) ),
	] );
	for ( const problem of [ "signedOut", "forbidden", "failed", "update", "network" ] ) {
		assert.deepEqual( await saveFormats( loaded, change ), { ok: false, problem } );
	}
} );

test( "without the server the last copy still reads messages, and cannot be changed", async ( context ) => {
	fakeBrowser( context, [
		stored( shops, "r1" ),
		() => Promise.reject( new TypeError( "offline" ) ),
		() => Response.json( {}, { status: 503 } ),
		() => Response.json( { signedIn: false }, { status: 401 } ),
	] );
	await loadFormats();
	for ( const readOnly of [ "offline", "offline", "signedOut" ] ) {
		const loaded = await loadFormats();
		assert.deepEqual( [ loaded.document, loaded.readOnly ], [ shops, readOnly ] );
	}
} );

test( "a demo never opens an account's formats to a browser whose session ended", async ( context ) => {
	const browser = fakeBrowser( context, [
		stored( shops, "r1" ),
		() => Response.json( { signedIn: false, demo: true }, { status: 401 } ),
	] );
	await loadFormats();
	const before  = new Map( browser.values );
	const loaded  = await loadFormats();
	assert.deepEqual( [ loaded.place, loaded.document, loaded.readOnly ], [ "server", shops, "signedOut" ] );
	assert.equal( loaded.demo, undefined );
	assert.deepEqual( browser.values, before );
	assert.equal( isDemoVisitor( { status: "signedOut", demo: true } ), false );
} );

test( "formats from a newer Rowboard are not replaced", async ( context ) => {
	fakeBrowser( context, [ () => Response.json( { enabled: true, revision: "r9", formats: { version: 2 } } ) ] );
	assert.equal( ( await loadFormats() ).readOnly, "update" );
} );

test( "only this browser's own formats count as a change from another tab", () => {
	const event = ( key: string | null ) => ( { key } ) as StorageEvent;
	assert.ok( isFormatsEvent( event( "general-data-dashboard.message-formats.v1" ) ) );
	assert.ok( !isFormatsEvent( event( "general-data-dashboard.message-formats-server.v1" ) ) );
	assert.ok( !isFormatsEvent( event( null ) ) );
} );

test( "a stale deletion never retries against an enlarged group", async ( context ) => {
	const newer   = {
		...shops,
		groups: [
			{
				...shops.groups[ 0 ],
				formats: [
					{
						id: "f1",
						wording: "Paid RM{amount}",
						from: { sourceId: null, packageName: null },
						direction: "debit" as const,
						currency: null,
						merchant: null,
					},
				],
			},
		],
	};
	const browser = fakeBrowser( context, [
		() => Response.json( { revision: "r2", formats: newer }, { status: 409 } ),
	] );
	const loaded  = { place: "server", document: shops, revision: "r1", readOnly: null } as const;
	assert.deepEqual( await saveFormats( loaded, removeGroup( shops.groups[ 0 ] ) ), {
		ok: false,
		problem: "changedElsewhere",
	} );
	assert.equal( browser.sent.length, 1 );
} );
