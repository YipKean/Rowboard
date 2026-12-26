import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { emptyState, serializeState } from "@/features/dashboard/review/model/reviewState";
import {
	discardReviewEdits,
	readReviewRaw,
	hasPendingReview,
	pushReview,
	refusedReviewBytes,
	restoreSetAsideReview,
	reviewRefusedKey,
	reviewStorageKey,
	syncReview,
	writeReview,
	writeReviewIfCurrent,
} from "@/features/dashboard/review/persistence/reviewStorage";
import {
	listSetAsideReviews,
	readSetAsideReview,
	removeSetAsideReview,
	setAsideReviewIds,
} from "@/features/dashboard/review/persistence/setAsideReviews";
import { tupleKey, type ReviewState } from "@/features/dashboard/review/model/reviewState";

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
	responses: Array<Response | Error | ( () => Response )>,
	values = new Map<string, string>(),
	quota = Infinity
) {
	const requests: RequestInit[] = [];
	values.set( "general-data-dashboard.workspace-scope.v1", "device" );
	_replace( context, "localStorage", {
		getItem: ( key: string ) => values.get( key ) ?? null,
		// Browsers count characters, whatever their size in an upload.
		setItem( key: string, value: string ) {
			const others = [ ...values ].filter( ( [ name ] ) => name !== key );
			const used   = others.reduce( ( total, [ name, text ] ) => total + name.length + text.length, 0 );
			if ( used + key.length + value.length > quota ) {
				throw new Error( "storage full" );
			}
			values.set( key, value );
		},
		removeItem: ( key: string ) => values.delete( key ),
		key: ( index: number ) => [ ...values.keys() ][ index ] ?? null,
		get length() {
			return values.size;
		},
	} );
	_replace( context, "fetch", async ( _url: string, init: RequestInit = {} ) => {
		requests.push( init );
		const next = responses.shift();
		if ( !next || next instanceof Error ) {
			throw next ?? new Error( "No response left." );
		}
		return typeof next === "function" ? next() : next;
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

// 790 notes of 2,000 three-byte characters: 1.6 million characters, but 4.8 million bytes.
function largeReview( revision: number ): ReviewState {
	const notes = Array.from( { length: 790 }, ( _, index ) => [
		tupleKey( "notes", `record-${ index }`, "review-note" ),
		{ value: "阿".repeat( 2000 ), status: "manual" },
	] );
	return {
		...emptyState(),
		revision,
		fields: [ { id: "review-note", datasetId: "notes", label: "Note", type: "text" } ],
		annotations: Object.fromEntries( notes ),
	} as ReviewState;
}

const HOSTED_BYTES = 4_400_000;
const tooLarge     = () => new Response( "Request Entity Too Large", { status: 413 } );
const answer       = ( revision: string, stored: ReviewState, maxBytes = HOSTED_BYTES ) =>
	json( { enabled: true, revision, maxBytes, review: stored } );

test( "edits the host refuses as too large outlive a newer server copy, a reload and a second refusal", async ( context ) => {
	const edits                = largeReview( 2 );
	const { values, requests } = fakeBrowser( context, [ tooLarge(), answer( "r2", review( 5 ), 5_000_000 ) ] );
	values.set( revisionKey, "r1" );
	const raw                  = writeReview( edits );
	assert.ok( Buffer.byteLength( raw ) > 4_700_000 && Buffer.byteLength( raw ) < 5_000_000 );
	assert.equal( await pushReview(), "tooLarge" );
	assert.equal( requests.length, 1 );
	assert.equal( values.has( attemptsKey ), false );
	assert.ok( hasPendingReview() );
	assert.equal( refusedReviewBytes(), Buffer.byteLength( raw ) );
	// Known to be too large now, so it is not sent again.
	assert.equal( await pushReview(), "tooLarge" );
	assert.equal( requests.length, 1 );

	assert.equal( await syncReview(), "setAside" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), review( 5 ) );
	assert.equal( hasPendingReview(), false );
	assert.equal( refusedReviewBytes(), null );
	const [ copy, ...others ] = listSetAsideReviews();
	assert.equal( others.length, 0 );
	assert.equal( readSetAsideReview( copy.id ), raw );
	assert.ok( copy.bytes > 4_700_000 );
	assert.ok( Math.abs( Date.parse( copy.savedAt ) - Date.now() ) < 60_000 );

	// A reload keeps only what is stored. Bringing the edits back makes them the pending ones again.
	fakeBrowser( context, [ answer( "r3", review( 6 ) ) ], values );
	assert.equal( await restoreSetAsideReview( copy.id ), "restored" );
	assert.deepEqual( setAsideReviewIds(), [] );
	assert.equal( values.get( reviewStorageKey ), raw );
	assert.ok( hasPendingReview() );
	assert.equal( await syncReview(), "setAside" );
	assert.equal( readSetAsideReview( copy.id ), raw );
	removeSetAsideReview( copy.id );
	assert.deepEqual( listSetAsideReviews(), [] );
} );

test( "the size is counted in bytes before sending, and edits made to fit are uploaded", async ( context ) => {
	const { values, requests } = fakeBrowser( context, [
		answer( "r1", review( 1 ) ),
		answer( "r1", review( 1 ) ),
		json( { revision: "r2" } ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( largeReview( 2 ) );
	assert.equal( await syncReview(), "tooLarge" );
	assert.deepEqual(
		requests.map( ( { method } ) => method ?? "GET" ),
		[ "GET" ]
	);
	const shorter              = { ...largeReview( 3 ), annotations: {} };
	writeReview( shorter );
	assert.equal( await syncReview(), "pushed" );
	assert.equal( requests.length, 3 );
	assert.equal( refusedReviewBytes(), null );
	assert.equal( hasPendingReview(), false );
} );

test( "without room for a copy, refused edits stay and the newer server copy waits", async ( context ) => {
	const edits      = largeReview( 2 );
	const raw        = serializeState( edits );
	const { values } = fakeBrowser(
		context,
		[ answer( "r1", review( 1 ) ), answer( "r2", review( 5 ) ), answer( "r2", review( 5 ) ) ],
		undefined,
		raw.length * 1.5
	);
	values.set( revisionKey, "r1" );
	writeReview( edits );
	assert.equal( await syncReview(), "tooLarge" );
	assert.equal( await syncReview(), "kept" );
	assert.equal( values.get( reviewStorageKey ), raw );
	assert.equal( values.get( revisionKey ), "r1" );
	assert.ok( hasPendingReview() );
	assert.deepEqual( listSetAsideReviews(), [] );

	assert.equal( await discardReviewEdits( readReviewRaw() ), "pulled" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), review( 5 ) );
	assert.equal( values.get( revisionKey ), "r2" );
	assert.equal( hasPendingReview(), false );
} );

test( "a copy that fits beside the edits but not beside the server's copy is taken back", async ( context ) => {
	const edits                                                        = largeReview( 2 );
	const raw                                                          = serializeState( edits );
	const newer                                                        = largeReview( 9 );
	newer.annotations[ tupleKey( "notes", "another", "review-note" ) ] = {
		value: "x".repeat( 2000 ),
		status: "manual",
	};
	const { values }                                                   = fakeBrowser(
		context,
		[ answer( "r1", review( 1 ) ), answer( "r2", newer ) ],
		undefined,
		raw.length * 2 + 1500
	);
	values.set( revisionKey, "r1" );
	writeReview( edits );
	assert.equal( await syncReview(), "tooLarge" );
	assert.equal( await syncReview(), "kept" );
	assert.equal( values.get( reviewStorageKey ), raw );
	assert.deepEqual( setAsideReviewIds(), [] );
} );

test( "discarding needs the server's copy, and an empty server leaves nothing", async ( context ) => {
	const { values } = fakeBrowser( context, [
		answer( "r1", review( 1 ) ),
		new TypeError( "offline" ),
		json( { signedIn: false }, 401 ),
		json( { enabled: true, revision: "", review: null } ),
	] );
	values.set( revisionKey, "r1" );
	const raw        = writeReview( largeReview( 2 ) );
	assert.equal( await syncReview(), "tooLarge" );
	assert.equal( await discardReviewEdits( readReviewRaw() ), "offline" );
	assert.equal( await discardReviewEdits( readReviewRaw() ), "signedOut" );
	assert.equal( values.get( reviewStorageKey ), raw );
	assert.ok( hasPendingReview() );
	assert.equal( await discardReviewEdits( readReviewRaw() ), "pulled" );
	assert.deepEqual( [ ...values.keys() ], [ "general-data-dashboard.workspace-scope.v1" ] );
} );

test( "discard preserves a newer working copy even if the server has no review", async ( context ) => {
	const release    = Promise.withResolvers<void>();
	const started    = Promise.withResolvers<void>();
	const { values } = fakeBrowser( context, [] );
	context.mock.method( globalThis, "fetch", async () => {
		started.resolve();
		await release.promise;
		return json( { enabled: true, revision: "", review: null } );
	} );
	const expected   = writeReview( review( 2 ) );
	const discard    = discardReviewEdits( expected );
	await started.promise;
	const newer      = writeReview( review( 3 ) );
	release.resolve();
	assert.equal( await discard, "changed" );
	assert.equal( values.get( reviewStorageKey ), newer );
	assert.ok( hasPendingReview() );
	assert.equal( await discardReviewEdits( expected ), "changed" );
	assert.equal( await discardReviewEdits( newer ), "pulled" );
} );

test( "a copy is not restored over other waiting edits, or when it is damaged or has no room", async ( context ) => {
	const { values } = fakeBrowser( context, [ answer( "r1", review( 1 ) ), answer( "r2", review( 5 ) ) ] );
	values.set( revisionKey, "r1" );
	const raw        = writeReview( largeReview( 2 ) );
	assert.equal( await syncReview(), "tooLarge" );
	assert.equal( await syncReview(), "setAside" );
	const [ id ]     = setAsideReviewIds();
	const before     = new Map( values );

	writeReview( review( 7 ) );
	assert.equal( await restoreSetAsideReview( id ), "pending" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), review( 7 ) );
	assert.equal( readSetAsideReview( id ), raw );

	const full = fakeBrowser( context, [], new Map( before ), raw.length * 1.5 );
	await assert.rejects( restoreSetAsideReview( id ), /storage full/ );
	assert.deepEqual( full.values, before );

	const key = [ ...before.keys() ].find( ( name ) => name.includes( id ) )!;
	for ( const damaged of [ "", "{", before.get( key )!.slice( 0, 500 ) ] ) {
		const broken = fakeBrowser( context, [], new Map( [ ...before, [ key, damaged ] ] ) );
		await assert.rejects( restoreSetAsideReview( id ) );
		assert.deepEqual( JSON.parse( broken.values.get( reviewStorageKey )! ), review( 5 ) );
		assert.equal( hasPendingReview(), false );
	}
} );

test( "edits the server calls invalid are set aside too; edits it never judged still give way", async ( context ) => {
	const { values } = fakeBrowser( context, [
		json( { error: "Review data: the data is not valid." }, 400 ),
		answer( "r2", review( 5 ) ),
		answer( "r3", review( 6 ) ),
	] );
	values.set( revisionKey, "r1" );
	const raw        = writeReview( review( 2 ) );
	assert.equal( await pushReview(), "failed" );
	assert.equal( await syncReview(), "setAside" );
	assert.equal( readSetAsideReview( setAsideReviewIds()[ 0 ] ), raw );
	writeReview( review( 8 ) );
	assert.equal( await syncReview(), "replaced" );
	assert.equal( setAsideReviewIds().length, 1 );
} );

test( "full storage before upload protects edits across a newer revision", async ( context ) => {
	const values       = new Map( [ [ revisionKey, "r1" ] ] );
	const { requests } = fakeBrowser( context, [ answer( "r2", review( 5 ) ) ], values, 2000 );
	const raw          = writeReview( review( 2 ) );
	const used         = [ ...values ].reduce( ( n, [ key, value ] ) => n + key.length + value.length, 0 );
	localStorage.setItem( "x", "x".repeat( 1999 - used ) );
	assert.equal( await pushReview(), "noSpace" );
	assert.equal( requests.length, 0 );
	assert.ok( refusedReviewBytes() );
	localStorage.removeItem( "x" );
	assert.equal( await syncReview(), "setAside" );
	assert.equal( readSetAsideReview( setAsideReviewIds()[ 0 ] ), raw );
} );

test( "a retry refused with full storage keeps the edit until a recovery copy can be verified", async ( context ) => {
	const values       = new Map( [ [ revisionKey, "r1" ] ] );
	const quota        = 4096;
	const { requests } = fakeBrowser(
		context,
		[
			new TypeError( "offline" ),
			answer( "r1", review( 1 ) ),
			() => {
				const used    = [ ...values ].reduce(
					( total, [ key, value ] ) => total + key.length + value.length,
					0
				);
				localStorage.setItem( "filler", "x".repeat( quota - used - "filler".length ) );
				const setItem = localStorage.setItem.bind( localStorage );
				context.mock.method( localStorage, "setItem", ( key: string, value: string ) => {
					if ( key === reviewRefusedKey ) {
						throw new DOMException( "Storage is full.", "QuotaExceededError" );
					}
					setItem( key, value );
				} );
				return json( { error: "Review data: the data is not valid." }, 400 );
			},
		],
		values,
		quota
	);
	const raw          = writeReview( review( 2 ) );
	assert.equal( await pushReview(), "offline" );
	const fingerprint  = values.get( attemptsKey );
	assert.ok( fingerprint );
	assert.equal( await pushReview(), "failed" );
	assert.equal( requests[ 0 ].body, requests[ 2 ].body );
	assert.equal( values.get( attemptsKey ), fingerprint );
	assert.equal( values.get( reviewRefusedKey ), "0" );
	assert.equal( values.get( reviewStorageKey ), raw );

	fakeBrowser( context, [ answer( "r2", review( 5 ) ), answer( "r2", review( 5 ) ) ], values, quota );
	assert.equal( await syncReview(), "kept" );
	assert.equal( values.get( reviewStorageKey ), raw );
	assert.ok( hasPendingReview() );
	assert.deepEqual( setAsideReviewIds(), [] );
	localStorage.removeItem( "filler" );
	assert.equal( await syncReview(), "setAside" );
	assert.equal( readSetAsideReview( setAsideReviewIds()[ 0 ] ), raw );
	assert.equal( values.get( revisionKey ), "r2" );
	assert.equal( hasPendingReview(), false );
} );

test( "a lost acknowledgement is still recognised while later edits are too large", async ( context ) => {
	const { values } = fakeBrowser( context, [
		new TypeError( "lost response" ),
		answer( "r2", review( 2 ) ),
		answer( "r3", review( 5 ) ),
	] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await pushReview(), "offline" );
	const raw        = writeReview( largeReview( 3 ) );
	assert.equal( await syncReview(), "tooLarge" );
	assert.equal( values.get( revisionKey ), "r2" );
	assert.equal( values.get( reviewStorageKey ), raw );
	assert.equal( await syncReview(), "setAside" );
	assert.equal( readSetAsideReview( setAsideReviewIds()[ 0 ] ), raw );
} );

test( "a viewer whose edits are refused still takes a newer server copy", async ( context ) => {
	const server     = review( 5 );
	const { values } = fakeBrowser( context, [ json( { enabled: true, revision: "r9", review: server } ) ] );
	values.set( revisionKey, "r1" );
	writeReview( review( 2 ) );
	assert.equal( await syncReview(), "replaced" );
	assert.deepEqual( JSON.parse( values.get( reviewStorageKey )! ), server );
} );
