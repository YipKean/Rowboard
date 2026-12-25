import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { forgetScopedKeys, workspaceStorage } from "@/lib/session/scopedStorage";
import {
	beginCleanup,
	prepareSignOut,
	leavingAccount,
	forgetSignOut,
	isSigningOut,
	hasStoredScope,
	pageWorkspaceScope,
	pendingCleanups,
	rememberAccountScope,
	scopedName,
	scopeForSession,
	scopeIsCurrent,
	storedScope,
	storeScope,
	WorkspaceScopeChangedError,
	type WorkspaceScope,
} from "@/lib/session/workspaceScope";

const MARKER  = "general-data-dashboard.workspace-scope.v1";
const CLEANUP = "general-data-dashboard.workspace-cleanup.v1";
const ALICE   = "0123456789abcdef";
const BOB     = "fedcba9876543210";

function fakeStorage( context: TestContext, values = new Map<string, string>() ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	context.after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, "localStorage", original );
		} else {
			Reflect.deleteProperty( globalThis, "localStorage" );
		}
	} );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			get length() {
				return values.size;
			},
			key: ( index: number ) => [ ...values.keys() ][ index ] ?? null,
			getItem: ( key: string ) => values.get( key ) ?? null,
			setItem: ( key: string, value: string ) => values.set( key, value ),
			removeItem: ( key: string ) => values.delete( key ),
		},
	} );
	return values;
}

const device: WorkspaceScope    = { kind: "device" };
const signedOut: WorkspaceScope = { kind: "signedOut" };
const alice: WorkspaceScope     = { kind: "account", scope: ALICE };
const bob: WorkspaceScope       = { kind: "account", scope: BOB };

test( "a session moves the page only to the account it names, to local mode, or off unscoped data", () => {
	const aliceSession = { status: "signedIn", username: "alice", role: "editor", scope: ALICE } as const;
	assert.deepEqual( scopeForSession( aliceSession, device ), alice );
	assert.deepEqual( scopeForSession( aliceSession, signedOut ), alice );
	assert.deepEqual( scopeForSession( aliceSession, bob ), alice );
	assert.equal( scopeForSession( aliceSession, alice ), null );

	// Expiry and a lost connection keep the account's copy; unscoped data is never shown signed out.
	assert.equal( scopeForSession( { status: "signedOut" }, alice ), null );
	assert.deepEqual( scopeForSession( { status: "signedOut" }, device ), signedOut );
	assert.equal( scopeForSession( { status: "signedOut" }, signedOut ), null );
	for ( const status of [ "unavailable", "loading" ] as const ) {
		assert.equal( scopeForSession( { status }, alice ), null );
		assert.equal( scopeForSession( { status }, device ), null );
	}

	assert.deepEqual( scopeForSession( { status: "off" }, alice ), device );
	assert.equal( scopeForSession( { status: "off" }, device ), null );
	const unknown: WorkspaceScope = { kind: "unknown" };
	assert.deepEqual( scopeForSession( aliceSession, unknown ), alice );
	assert.deepEqual( scopeForSession( { status: "off" }, unknown ), device );
	assert.deepEqual( scopeForSession( { status: "signedOut" }, unknown ), signedOut );
	assert.equal( scopeForSession( { status: "unavailable" }, unknown ), null );
} );

test( "the stored scope ignores values that are not a known scope", ( context ) => {
	const values = fakeStorage( context );
	assert.deepEqual( storedScope(), { kind: "unknown" } );
	assert.equal( hasStoredScope(), false );
	for ( const bad of [ "account:", "account:XYZ", `account:${ ALICE }0`, "signed-in", "" ] ) {
		values.set( MARKER, bad );
		assert.deepEqual( storedScope(), { kind: "unknown" }, bad );
	}
	values.set( MARKER, "signed-out" );
	assert.deepEqual( storedScope(), signedOut );
	assert.equal( hasStoredScope(), true );
	values.set( MARKER, "device" );
	assert.deepEqual( storedScope(), device );
	assert.equal( hasStoredScope(), true );
	values.delete( MARKER );
	assert.deepEqual( storedScope(), { kind: "unknown" } );
} );

// One page in one process: its scope is fixed at the first storage use.
test( "a page keeps its account's names, and stops reading and writing once another tab moves the browser", ( context ) => {
	const values = fakeStorage( context, new Map( [ [ MARKER, `account:${ ALICE }` ] ] ) );
	assert.deepEqual( pageWorkspaceScope(), alice );
	assert.equal( scopedName( "general-data-dashboard.review.v1" ), `general-data-dashboard.review.v1@${ ALICE }` );

	workspaceStorage.set( "general-data-dashboard.review.v1", "alice's copy" );
	values.set( `general-data-dashboard.view-config-server.v1@${ ALICE }`, "views" );
	values.set( `general-data-dashboard.review.v1@${ BOB }`, "bob's copy" );
	values.set( "general-data-dashboard.review.v1", "unscoped copy" );
	values.set( "general-data-dashboard.live-record-hours.v1", "24" );
	assert.equal( workspaceStorage.get( "general-data-dashboard.review.v1" ), "alice's copy" );

	// Bob signs in elsewhere: this page sees nothing and writes nothing until it reloads.
	rememberAccountScope( BOB );
	assert.equal( scopeIsCurrent(), false );
	assert.equal( workspaceStorage.get( "general-data-dashboard.review.v1" ), null );
	assert.throws(
		() => workspaceStorage.set( "general-data-dashboard.review.v1", "late" ),
		WorkspaceScopeChangedError
	);
	assert.throws(
		() => workspaceStorage.remove( "general-data-dashboard.review.v1" ),
		WorkspaceScopeChangedError
	);
	assert.equal( values.get( `general-data-dashboard.review.v1@${ ALICE }` ), "alice's copy" );

	// A delayed cleanup for Alice must not sign out Bob's newer login.
	beginCleanup( ALICE );
	assert.equal( values.get( MARKER ), "account:" + BOB );
	assert.deepEqual( pendingCleanups(), [ ALICE ] );
	forgetScopedKeys( ALICE );
	assert.deepEqual(
		[ ...values.keys() ].sort(),
		[
			CLEANUP,
			"general-data-dashboard.live-record-hours.v1",
			"general-data-dashboard.review.v1",
			`general-data-dashboard.review.v1@${ BOB }`,
			MARKER,
		].sort()
	);

	// Re-entering the account does not discard its unfinished cleanup record.
	rememberAccountScope( ALICE );
	assert.deepEqual( pendingCleanups(), [ ALICE ] );
	assert.equal( values.has( CLEANUP ), true );
} );

test( "a cleanup list that cannot be parsed fails closed, and only valid scopes are kept", ( context ) => {
	const values = fakeStorage( context );
	values.set( CLEANUP, "not json" );
	assert.throws( () => pendingCleanups(), /cleanup list could not be read/ );
	values.set( CLEANUP, JSON.stringify( [ ALICE, "../other", 7, BOB ] ) );
	assert.deepEqual( pendingCleanups(), [ ALICE, BOB ] );
	rememberAccountScope( "not-a-scope" );
	assert.equal( values.has( MARKER ), false );
} );

test( "a refused scope write is reported so callers can retry the complete transition", ( context ) => {
	const values  = fakeStorage( context );
	const storage = globalThis.localStorage;
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			...storage,
			setItem: () => {
				throw new Error( "quota" );
			},
		},
	} );
	assert.equal( storeScope( alice ), false );
	assert.equal( rememberAccountScope( ALICE ), false );
	assert.deepEqual( values, new Map() );
} );

test( "without Web Locks a pending logout blocks drafts, and a refusal releases the barrier", async ( context ) => {
	const values   = fakeStorage( context, new Map( [ [ MARKER, "account:" + ALICE ] ] ) );
	const original = Object.getOwnPropertyDescriptor( globalThis, "navigator" );
	Object.defineProperty( globalThis, "navigator", { configurable: true, value: {} } );
	context.after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, "navigator", original );
		} else {
			Reflect.deleteProperty( globalThis, "navigator" );
		}
	} );
	prepareSignOut( ALICE, [ "draft:first" ] );
	assert.deepEqual( leavingAccount(), { scope: ALICE, approved: [ "draft:first" ] } );
	assert.equal( await isSigningOut( ALICE ), true );
	assert.equal( await isSigningOut( BOB ), false );
	assert.deepEqual( pendingCleanups(), [] );
	forgetSignOut( ALICE );
	assert.equal( await isSigningOut( ALICE ), false );
	assert.equal( values.get( MARKER ), "account:" + ALICE );
	beginCleanup( ALICE );
	assert.equal( values.get( MARKER ), "signed-out" );
} );
