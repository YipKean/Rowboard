import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { defaultTableForDataset, tableItem, type DashboardViewConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { SessionState } from "@/lib/session/session";
import { forgetScopedKeys } from "@/lib/session/scopedStorage";
import {
	canDraftOffline,
	hasOfflineViewDrafts,
	isDraftBase,
	offlineViewDraftIds,
	readOfflineViewDrafts,
	rememberViewPermission,
	removeOfflineViewDraft,
	saveOfflineViewDraft,
} from "@/features/dashboard/persistence/offlineViewDrafts";

const scopeKey      = "general-data-dashboard.workspace-scope.v1";
const scope         = "0123456789abcdef";
const otherScope    = "fedcba9876543210";
const permissionKey = "general-data-dashboard.offline-view-draft-permission.v1@" + scope;

function dataset( id: string ): DatasetDefinition {
	return {
		id,
		label: id,
		recordId: "id",
		fields: [ { id: "id", label: "Id", type: "text" } ],
		capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
	};
}

function view( id: string ): DashboardViewConfig {
	return {
		id,
		name: id,
		items: [ tableItem( defaultTableForDataset( dataset( "local-import" ), id + "-table", "full" ) ) ],
	};
}

// An edit of `view( id )`, saved as a draft of it.
function save( id: string, revision: string, edit: DashboardViewConfig = { ...view( id ), name: id + " edit" } ) {
	return saveOfflineViewDraft( edit, view( id ), revision );
}

function session( role: "owner" | "editor" | "viewer", account = scope ): SessionState {
	return { status: "signedIn", username: "synthetic", role, scope: account };
}

function fakeBrowser( context: TestContext ) {
	const values     = new Map<string, string>( [ [ scopeKey, "account:" + scope ] ] );
	const descriptor = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	context.after( () => {
		if ( descriptor ) {
			Object.defineProperty( globalThis, "localStorage", descriptor );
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

test( "each offline save is an immutable account-scoped snapshot and can be removed by id", async ( context ) => {
	const values = fakeBrowser( context );
	rememberViewPermission( session( "editor" ) );
	const first  = await save( "first", "revision-a" );
	const second = await save( "second", "revision-b" );

	assert.notEqual( first.id, second.id );
	assert.ok( values.has( "general-data-dashboard.offline-view-draft.v1." + first.id + "@" + scope ) );
	assert.ok( values.has( "general-data-dashboard.offline-view-draft.v1." + second.id + "@" + scope ) );
	assert.deepEqual(
		readOfflineViewDrafts()
			.map( ( draft ) => draft.id )
			.sort(),
		[ first.id, second.id ].sort()
	);
	assert.equal( hasOfflineViewDrafts(), true );
	assert.deepEqual( offlineViewDraftIds().sort(), [ first.id, second.id ].sort() );

	removeOfflineViewDraft( first.id );
	assert.deepEqual(
		readOfflineViewDrafts().map( ( draft ) => draft.id ),
		[ second.id ]
	);
	assert.equal( hasOfflineViewDrafts(), true );

	forgetScopedKeys( scope );
	assert.deepEqual( readOfflineViewDrafts(), [] );
	assert.equal( canDraftOffline(), false );
	assert.equal( hasOfflineViewDrafts(), false );
} );

test( "a LAN browser without randomUUID can save, reopen and remove a draft", async ( context ) => {
	fakeBrowser( context );
	const descriptor      = Object.getOwnPropertyDescriptor( globalThis, "crypto" );
	const getRandomValues = crypto.getRandomValues.bind( crypto );
	Object.defineProperty( globalThis, "crypto", { configurable: true, value: { getRandomValues } } );
	context.after( () => {
		Object.defineProperty( globalThis, "crypto", descriptor! );
	} );
	rememberViewPermission( session( "editor" ) );
	const draft           = await save( "lan", "r1" );
	assert.match( draft.id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/ );
	assert.deepEqual( readOfflineViewDrafts(), [ draft ] );
	removeOfflineViewDraft( draft.id );
	assert.equal( hasOfflineViewDrafts(), false );
} );

test( "saved view configs are normalized and invalid drafts are not exposed", async ( context ) => {
	const values         = fakeBrowser( context );
	rememberViewPermission( session( "owner" ) );
	const withExtraField = { ...view( "safe" ), credential: "synthetic-secret" } as DashboardViewConfig;
	const saved          = await save( "safe", "", withExtraField );
	assert.equal( "credential" in saved.view, false );

	const storedKey = "general-data-dashboard.offline-view-draft.v1." + saved.id + "@" + scope;
	const stored    = JSON.parse( values.get( storedKey )! );
	assert.equal( "credential" in stored.view, false );
	assert.deepEqual( readOfflineViewDrafts(), [ saved ] );

	values.set( storedKey, JSON.stringify( { ...stored, base: undefined } ) );
	const [ legacy ] = readOfflineViewDrafts();
	assert.equal( legacy.view.name, "safe" );
	assert.equal( isDraftBase( legacy, view( "safe" ) ), false );

	values.set( storedKey, JSON.stringify( { ...stored, base: view( "another" ) } ) );
	assert.deepEqual( readOfflineViewDrafts(), [] );
	values.set( storedKey, JSON.stringify( { ...stored, revision: "x".repeat( 1_025 ) } ) );
	assert.deepEqual( readOfflineViewDrafts(), [] );
	assert.equal( hasOfflineViewDrafts(), true );
	await assert.rejects( saveOfflineViewDraft( view( "one" ), view( "two" ), "r1" ), /configuration is invalid/i );
} );

test( "a draft publishes only over the saved view it was edited from, not another view with its id", async ( context ) => {
	fakeBrowser( context );
	rememberViewPermission( session( "editor" ) );
	const draft     = await save( "view-overview", "r1" );
	const reordered = Object.fromEntries( Object.entries( view( "view-overview" ) ).reverse() );
	assert.equal( isDraftBase( draft, reordered as DashboardViewConfig ), true );
	// A display-only fallback and a hidden server view can share an id and still differ.
	const hidden    = {
		...view( "view-overview" ),
		items: [ tableItem( defaultTableForDataset( dataset( "missing-import" ), "hidden-table", "full" ) ) ],
	};
	assert.equal( isDraftBase( draft, hidden ), false );
	assert.equal( isDraftBase( draft, { ...view( "view-overview" ), name: "Renamed elsewhere" } ), false );
	assert.equal( isDraftBase( draft, undefined ), false );
} );

test( "only the last confirmed matching account role authorizes local draft creation", async ( context ) => {
	const values = fakeBrowser( context );
	assert.equal( canDraftOffline(), false );
	rememberViewPermission( session( "editor", otherScope ) );
	rememberViewPermission( { status: "unavailable" } );
	assert.equal( values.has( permissionKey ), false );
	assert.equal( canDraftOffline(), false );

	rememberViewPermission( session( "viewer" ) );
	assert.equal( canDraftOffline(), false );
	await assert.rejects( save( "blocked", "r1" ), /confirmed editor or owner/i );

	rememberViewPermission( session( "owner" ) );
	assert.equal( canDraftOffline(), true );
	rememberViewPermission( session( "viewer" ) );
	assert.equal( canDraftOffline(), false );
} );

test( "a changed workspace scope blocks access and warns conservatively before sign-out cleanup", async ( context ) => {
	const values = fakeBrowser( context );
	rememberViewPermission( session( "editor" ) );
	await save( "pending", "r1" );

	values.set( scopeKey, "account:" + otherScope );
	assert.equal( canDraftOffline(), false );
	assert.equal( hasOfflineViewDrafts(), true );
	assert.deepEqual( offlineViewDraftIds(), [ "unreadable" ] );
	assert.throws( () => readOfflineViewDrafts(), /current account workspace/i );
	assert.throws( () => removeOfflineViewDraft( "not-a-draft-id" ), /id is invalid/i );
	await assert.rejects( save( "blocked", "r2" ), /current account workspace/i );
} );

test( "local-only or signed-out scopes cannot create drafts", async ( context ) => {
	const values = fakeBrowser( context );
	rememberViewPermission( session( "editor" ) );
	values.set( scopeKey, "signed-out" );
	assert.equal( canDraftOffline(), false );
	await assert.rejects( save( "blocked", "r1" ), /current account workspace/i );
} );
