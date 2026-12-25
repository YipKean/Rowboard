import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { emptyState, serializeState } from "@/features/dashboard/review/model/reviewState";
import {
	pushReview,
	reviewStorageKey,
	syncReview,
	writeReview,
	writeReviewIfCurrent,
} from "@/features/dashboard/review/persistence/reviewStorage";

const revisionKey = "general-data-dashboard.review-revision.v1";
const pendingKey  = "general-data-dashboard.review-pending.v1";
const attemptsKey = "general-data-dashboard.review-attempts.v1";

function _replace( context: TestContext, key: string, value: unknown ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, key );
	context.after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, key, original );
		} else {
			Reflect.deleteProperty( globalThis, key );
		}
	} );
	Object.defineProperty( globalThis, key, { configurable: true, value } );
}

function fakeBrowser(
	context: TestContext,
	responses: Array<Response | Error>,
	values = new Map<string, string>()
) {
	const requests: RequestInit[] = [];
	values.set( "general-data-dashboard.workspace-scope.v1", "device" );
	_replace( context, "localStorage", {
		getItem: ( key: string ) => values.get( key ) ?? null,
		setItem: ( key: string, value: string ) => values.set( key, value ),
		removeItem: ( key: string ) => values.delete( key ),
	} );
	_replace( context, "fetch", async ( _url: string, init: RequestInit = {} ) => {
		requests.push( init );
		const next = responses.shift();
		if ( !next || next instanceof Error ) {
			throw next ?? new Error( "No response left." );
		}
		return next;
	} );
	return { values, requests };
}

function review( revision: number ) {
	return { ...emptyState(), revision, lookups: [ { id: "lookup-a", name: `List ${ revision }`, values: [] } ] };
}

const json = ( body: unknown, status = 200 ) => Response.json( body, { status } );

test( "stale review writes leave the persisted value intact and storage errors propagate", ( context ) => {
	const values = new Map<string, string>( [ [ reviewStorageKey, "newer-tab-value" ] ] );
	values.set( "general-data-dashboard.workspace-scope.v1", "device" );
	_replace( context, "localStorage", {
		getItem: ( key: string ) => values.get( key ) ?? null,
		setItem: () => {
			throw new Error( "storage full" );
		},
	} );
	assert.deepEqual( writeReviewIfCurrent( "older-tab-value", emptyState() ), { written: false } );
	assert.throws( () => writeReviewIfCurrent( "newer-tab-value", emptyState() ), /storage full/ );
	assert.equal( values.get( reviewStorageKey ), "newer-tab-value" );
} );

test( "review data saved before server storage existed moves to the empty server", async ( context ) => {
	const local                = serializeState( review( 1 ) );
	const { values, requests } = fakeBrowser(
		context,
		[ json( { enabled: true, revision: "", review: null } ), json( { revision: "r1" } ) ],
		new Map( [ [ reviewStorageKey, local ] ] )
	);
	assert.equal( await syncReview(), "pushed" );
	assert.deepEqual( JSON.parse( String( requests[ 1 ].body ) ), { baseRevision: "", review: JSON.parse( local ) } );
	assert.equal( values.get( revisionKey ), "r1" );
	assert.equal( values.has( pendingKey ), false );
} );

test( "the server copy loads when this browser has no edits, and wins over edits it does not know", async ( context ) => {
	const server     = review( 9 );
	const { values } = fakeBrowser( context, [
		json( { enabled: true, revision: "r2", review: server } ),
		json( { enabled: true, revision: "r3", review: server } ),
	] );
	values.set( revisionKey, "r1" );
	values.set( reviewStorageKey, serializeState( review( 1 ) ) );
	assert.equal( await syncReview(), "pulled" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), server );

	writeReview( review( 10 ) );
	assert.equal( await syncReview(), "replaced" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), server );
	assert.equal( values.get( revisionKey ), "r3" );
	assert.equal( values.has( pendingKey ), false );
} );

test( "edits made offline stay pending and upload against the revision they started from", async ( context ) => {
	const { values, requests } = fakeBrowser( context, [
		new TypeError( "offline" ),
		json( { enabled: true, revision: "r1", review: review( 1 ) } ),
		json( { revision: "r2" } ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await pushReview(), "offline" );
	assert.equal( values.get( pendingKey ), "1" );

	assert.equal( await pushReview(), "pushed" );
	assert.equal( JSON.parse( String( requests[ 2 ].body ) ).baseRevision, "r1" );
	assert.equal( values.get( revisionKey ), "r2" );
	assert.equal( values.has( pendingKey ), false );
	assert.equal( await pushReview(), "unchanged" );
} );

test( "an upload refused as stale takes the server copy; a removed server copy is seeded again", async ( context ) => {
	const server     = review( 5 );
	const { values } = fakeBrowser( context, [
		json( { revision: "r9", review: server }, 409 ),
		json( { revision: "", review: null }, 409 ),
		json( { revision: "r1" } ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await pushReview(), "replaced" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), server );

	writeReview( review( 6 ) );
	assert.equal( await pushReview(), "pushed" );
	assert.equal( values.get( revisionKey ), "r1" );
} );

test( "with server storage off nothing is uploaded", async ( context ) => {
	const { values } = fakeBrowser( context, [ json( { enabled: false } ) ] );
	writeReview( review( 1 ) );
	assert.equal( await syncReview(), "off" );
	assert.equal( values.get( pendingKey ), "1" );
} );

test( "a lost upload acknowledgement preserves later edits from the same device", async ( context ) => {
	const { values, requests } = fakeBrowser( context, [
		new TypeError( "lost response" ),
		json( { enabled: true, revision: "r2", review: review( 2 ) } ),
		json( { revision: "r3" } ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await pushReview(), "offline" );
	assert.ok( requests[ 0 ].signal instanceof AbortSignal );
	writeReview( review( 3 ) );
	assert.equal( await syncReview(), "pushed" );
	assert.deepEqual( JSON.parse( String( requests[ 2 ].body ) ), { baseRevision: "r2", review: review( 3 ) } );
	assert.equal( values.get( reviewStorageKey ), serializeState( review( 3 ) ) );
	assert.equal( values.has( pendingKey ), false );
} );

test( "an incompatible pull or conflict preserves the working copy and its base", async ( context ) => {
	const invalid    = {
		...review( 2 ),
		fields: [
			{ id: "review-count", datasetId: "notes", label: "Count", type: "number", parseFrom: "missing" },
		],
	};
	const { values } = fakeBrowser( context, [
		json( { enabled: true, revision: "r2", review: invalid } ),
		json( { revision: "r2", review: invalid }, 409 ),
	] );
	const datasets   = () => [
		{
			id: "notes",
			label: "Notes",
			recordId: "id",
			fields: [],
			capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
		},
	];
	values.set( revisionKey, "r1" );
	const raw        = writeReview( review( 1 ) );
	for ( const operation of [ syncReview, pushReview ] ) {
		assert.equal( await operation( datasets ), "invalid" );
		assert.equal( values.get( reviewStorageKey ), raw );
		assert.equal( values.get( revisionKey ), "r1" );
		assert.equal( values.get( pendingKey ), "1" );
	}
} );

test( "signed out, a read stops and the edits stay pending in this browser", async ( context ) => {
	const { values, requests } = fakeBrowser( context, [
		json( { error: "Sign in to use the workspace.", signedIn: false }, 401 ),
		json( { revision: "r2" } ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await syncReview(), "signedOut" );
	assert.equal( values.get( pendingKey ), "1" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), review( 2 ) );

	// After signing in (the server now answers), the same edits upload against the revision they started from.
	assert.equal( await pushReview(), "pushed" );
	assert.equal( JSON.parse( String( requests[ 1 ].body ) ).baseRevision, "r1" );
	assert.equal( values.has( pendingKey ), false );
} );

test( "an upload refused with 401 or 403 keeps the edits and does not count as a lost upload", async ( context ) => {
	const { values } = fakeBrowser( context, [
		json( { signedIn: false }, 401 ),
		json( { signedIn: true }, 403 ),
		json( { revision: "r2" } ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await pushReview(), "signedOut" );
	assert.equal( values.has( attemptsKey ), false );
	assert.equal( await pushReview(), "forbidden" );
	assert.equal( values.has( attemptsKey ), false );
	assert.equal( values.get( pendingKey ), "1" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), review( 2 ) );

	// A refused attempt leaves earlier ambiguous ones in place.
	values.set( attemptsKey, "earlier" );
	const refused = fakeBrowser(
		context,
		[ json( { enabled: true, revision: "r1", review: review( 1 ) } ), json( { signedIn: true }, 403 ) ],
		values
	);
	assert.equal( await pushReview(), "forbidden" );
	assert.equal( values.get( attemptsKey ), "earlier" );
	assert.equal( refused.requests.length, 2 );
} );

test( "a viewer whose edits are refused still takes a newer server copy", async ( context ) => {
	const server     = review( 5 );
	const { values } = fakeBrowser( context, [ json( { enabled: true, revision: "r9", review: server } ) ] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await syncReview(), "replaced" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), server );
} );
