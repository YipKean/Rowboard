import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
	defaultTableForDataset,
	tableItem,
	type DashboardTableItem,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { forgetScopedKeys } from "@/lib/session/scopedStorage";
import {
	hasViewWorkingCopies,
	hasViewWorkingCopy,
	isUnapprovedWorkingCopy,
	listViewWorkingCopies,
	openViewWriters,
	removeViewWorkingCopy,
	storeViewWorkingCopy,
	viewWorkingCopyEntries,
	viewWriterId,
	withViewCopyLock,
} from "@/features/dashboard/persistence/viewWorkingCopy";

const scopeKey   = "general-data-dashboard.workspace-scope.v1";
const leavingKey = "general-data-dashboard.workspace-leaving.v1";
const scope      = "0123456789abcdef";
const prefix     = "general-data-dashboard.view-working-copy.v1.";
const otherTab   = "11111111-2222-4333-8444-555555555555";

const dataset: DatasetDefinition = {
	id: "local-import",
	label: "Import",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

function view( id: string, name = id ): DashboardViewConfig {
	return { id, name, items: [ tableItem( defaultTableForDataset( dataset, `${ id }-table`, "full" ) ) ] };
}

function copyOf( edit: DashboardViewConfig, base: DashboardViewConfig | null = view( edit.id ) ) {
	return { view: edit, base, revision: "revision-a" };
}

function stored( key: string ) {
	return `${ key }@${ scope }`;
}

function fakeBrowser( context: TestContext ) {
	const values     = new Map<string, string>( [ [ scopeKey, "account:" + scope ] ] );
	const full       = { value: false };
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
			setItem: ( key: string, value: string ) => {
				if ( full.value ) {
					throw new DOMException( "Full", "QuotaExceededError" );
				}
				values.set( key, value );
			},
			removeItem: ( key: string ) => values.delete( key ),
		},
	} );
	return { values, full };
}

test( "a kept view is read back with the view it started from, under this page's key", ( context ) => {
	const { values } = fakeBrowser( context );
	const ref        = storeViewWorkingCopy( copyOf( view( "orders", "Orders edited" ) ) );

	assert.equal( ref.key, `${ prefix }orders.${ viewWriterId() }` );
	assert.ok( values.has( stored( ref.key ) ) );
	const [ copy ] = listViewWorkingCopies().copies;
	assert.deepEqual( copy.view, view( "orders", "Orders edited" ) );
	assert.deepEqual( copy.base, view( "orders" ) );
	assert.equal( copy.revision, "revision-a" );
	assert.equal( copy.editId, ref.editId );
	assert.equal( copy.writerId, viewWriterId() );
	assert.ok( Date.parse( copy.savedAt ) <= Date.now() );
	assert.equal( hasViewWorkingCopy( ref ), true );
} );

test( "one entry per view is replaced by each edit, and an old generation removes nothing", ( context ) => {
	fakeBrowser( context );
	const first  = storeViewWorkingCopy( copyOf( view( "orders", "One" ) ) );
	const second = storeViewWorkingCopy( copyOf( view( "orders", "Two" ) ) );

	assert.equal( first.key, second.key );
	assert.notEqual( first.editId, second.editId );
	removeViewWorkingCopy( first );
	assert.deepEqual(
		listViewWorkingCopies().copies.map( ( copy ) => copy.view.name ),
		[ "Two" ]
	);
	removeViewWorkingCopy( second );
	assert.deepEqual( listViewWorkingCopies().copies, [] );
} );

test( "a name and a column label being retyped stay blank, beside a structure that opens", ( context ) => {
	const { values } = fakeBrowser( context );
	const edit       = view( "orders", "  " );
	const table      = edit.items[ 0 ] as DashboardTableItem;
	table.fields     = [ { ...table.fields[ 0 ], label: "" } ];
	const ref        = storeViewWorkingCopy( copyOf( edit ) );

	const raw      = JSON.parse( values.get( stored( ref.key ) )! );
	assert.equal( raw.view.name, "-" );
	assert.equal( raw.view.items[ 0 ].fields[ 0 ].label, "-" );
	const [ copy ] = listViewWorkingCopies().copies;
	assert.equal( copy.view.name, "  " );
	assert.equal( ( copy.view.items[ 0 ] as DashboardTableItem ).fields[ 0 ].label, "" );
} );

test( "a view that is invalid for another reason is refused, and nothing else is stored", ( context ) => {
	const { values }                                      = fakeBrowser( context );
	const edit                                            = view( "orders" );
	( edit.items[ 0 ] as DashboardTableItem ).visibleRows = 0;

	assert.throws( () => storeViewWorkingCopy( copyOf( edit ) ) );
	assert.throws( () => storeViewWorkingCopy( copyOf( view( "orders" ), view( "payments" ) ) ) );
	assert.equal( values.size, 1 );
} );

test( "each entry is read on its own, and an unreadable one stays until removed", ( context ) => {
	const { values } = fakeBrowser( context );
	const good       = storeViewWorkingCopy( copyOf( view( "orders" ) ) );
	const raw        = JSON.parse( values.get( stored( good.key ) )! );
	const broken     = `${ prefix }broken.${ otherTab }`;
	const moved      = `${ prefix }moved.${ otherTab }`;
	const blanks     = `${ prefix }orders.${ otherTab }`;
	values.set( stored( broken ), "{not json" );
	// Its view belongs to another id than its key.
	values.set( stored( moved ), JSON.stringify( raw ) );
	// A blank entry may only replace a column that exists.
	values.set( stored( blanks ), JSON.stringify( { ...raw, blanks: { labels: [ [ 9, 9, "" ] ] } } ) );

	const listed = listViewWorkingCopies();
	assert.deepEqual(
		listed.copies.map( ( copy ) => copy.key ),
		[ good.key ]
	);
	assert.deepEqual( listed.unreadable.map( ( entry ) => entry.key ).sort(), [ broken, moved, blanks ].sort() );
	for ( const entry of listed.unreadable ) {
		removeViewWorkingCopy( entry );
	}
	assert.deepEqual( listViewWorkingCopies().unreadable, [] );
	assert.equal( listViewWorkingCopies().copies.length, 1 );
} );

test( "a full store throws and leaves the earlier generation", ( context ) => {
	const { full } = fakeBrowser( context );
	storeViewWorkingCopy( copyOf( view( "orders", "Kept" ) ) );
	full.value     = true;

	assert.throws( () => storeViewWorkingCopy( copyOf( view( "orders", "Lost" ) ) ), /Full/ );
	assert.deepEqual(
		listViewWorkingCopies().copies.map( ( copy ) => copy.view.name ),
		[ "Kept" ]
	);
} );

test( "two tabs keep their own entry of one view, and removing one leaves the other", ( context ) => {
	const { values } = fakeBrowser( context );
	const mine       = storeViewWorkingCopy( copyOf( view( "orders", "Mine" ) ) );
	const raw        = JSON.parse( values.get( stored( mine.key ) )! );
	const theirs     = `${ prefix }orders.${ otherTab }`;
	values.set( stored( theirs ), JSON.stringify( { ...raw, view: view( "orders", "Theirs" ), editId: otherTab } ) );

	assert.deepEqual(
		listViewWorkingCopies()
			.copies.map( ( copy ) => copy.view.name )
			.sort(),
		[ "Mine", "Theirs" ]
	);
	removeViewWorkingCopy( mine );
	assert.deepEqual(
		listViewWorkingCopies().copies.map( ( copy ) => copy.view.name ),
		[ "Theirs" ]
	);
} );

test( "a write runs under this page's writer lock, which other tabs can see", async ( context ) => {
	fakeBrowser( context );
	let ran = false;
	await withViewCopyLock( () => {
		ran = true;
	} );

	assert.equal( ran, true );
	assert.equal( ( await openViewWriters() ).has( viewWriterId() ), true );
} );

test( "nothing is written while the account signs out of this browser", async ( context ) => {
	const { values } = fakeBrowser( context );
	values.set( leavingKey, JSON.stringify( { scope, approved: [] } ) );
	let ran          = false;

	await assert.rejects(
		withViewCopyLock( () => {
			ran = true;
		} )
	);
	assert.equal( ran, false );
} );

test( "sign-out lists every generation and its cleanup spares the ones nobody approved", ( context ) => {
	const { values } = fakeBrowser( context );
	const first      = storeViewWorkingCopy( copyOf( view( "orders" ) ) );
	const second     = storeViewWorkingCopy( copyOf( view( "payments" ) ) );
	const approved   = viewWorkingCopyEntries();
	assert.deepEqual(
		approved.sort(),
		[ `${ first.key }:${ first.editId }`, `${ second.key }:${ second.editId }` ].sort()
	);

	// Another tab writes after the confirmation: a new generation, so a new entry.
	const later = storeViewWorkingCopy( copyOf( view( "payments", "Later" ) ) );
	assert.equal( approved.includes( `${ later.key }:${ later.editId }` ), false );
	forgetScopedKeys( scope, ( key ) => isUnapprovedWorkingCopy( key, approved ) );

	assert.equal( values.has( stored( first.key ) ), false );
	assert.equal( values.has( stored( later.key ) ), true );
	assert.equal( isUnapprovedWorkingCopy( stored( "general-data-dashboard.view-config.v1" ), [] ), false );
} );

// Last: moving the stored scope leaves this page stale for good.
test( "once another tab changes the account, this page neither reads nor writes copies", ( context ) => {
	const { values } = fakeBrowser( context );
	storeViewWorkingCopy( copyOf( view( "orders" ) ) );
	values.set( scopeKey, "signed-out" );

	assert.throws( () => listViewWorkingCopies() );
	assert.throws( () => storeViewWorkingCopy( copyOf( view( "orders" ) ) ) );
	assert.deepEqual( viewWorkingCopyEntries(), [ "unreadable" ] );
	assert.equal( hasViewWorkingCopies(), true );
} );
