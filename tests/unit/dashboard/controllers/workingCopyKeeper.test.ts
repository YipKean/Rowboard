import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { defaultTableForDataset, tableItem, type DashboardViewConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { WorkingCopyKeeper } from "@/features/dashboard/controllers/workingCopyKeeper";
import {
	listViewWorkingCopies,
	storeViewWorkingCopy,
} from "@/features/dashboard/persistence/viewWorkingCopy";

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

function fakeBrowser( context: TestContext ) {
	const values     = new Map<string, string>( [ [ "general-data-dashboard.workspace-scope.v1", "device" ] ] );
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

const saved = view( "orders", "Orders" );

// The page as it stands after an edit of the saved Orders view, or of a view of its own.
function page( draft: DashboardViewConfig, mayKeep = true ) {
	return {
		drafts: { [ draft.id ]: draft },
		shown: [ saved ],
		persisted: new Set( [ "orders" ] ),
		revision: "r1",
		mayKeep,
	};
}

// Writes wait for a lock.
const settled = () => wait( 20 );

function kept() {
	return listViewWorkingCopies().copies.map( ( copy ) => [ copy.view.name, copy.base?.name ?? null ] );
}

test( "only a view the user edited is kept, with the saved view it started from", async ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	// Hydration or reconciliation can leave a draft that differs, without a user edit.
	keeper.sync( page( view( "orders", "Reconciled" ) ) );
	await settled();
	assert.deepEqual( kept(), [] );

	keeper.touch( "orders" );
	keeper.sync( page( view( "orders", "Edited" ) ) );
	assert.equal( keeper.outcomes().get( "orders" ), "pending" );
	await settled();
	assert.equal( keeper.outcomes().get( "orders" ), "stored" );
	assert.deepEqual( kept(), [ [ "Edited", "Orders" ] ] );

	keeper.sync( page( view( "orders", "Orders" ) ) );
	assert.deepEqual( kept(), [] );
	assert.equal( keeper.outcomes().size, 0 );
} );

test( "edits made while a write waits are in it, and a viewer keeps nothing", async ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	for ( const name of [ "E", "Ed", "Edited" ] ) {
		keeper.touch( "orders" );
		keeper.sync( page( view( "orders", name ) ) );
	}
	keeper.touch( "new" );
	keeper.sync( page( view( "new", "Viewer's" ), false ) );
	await settled();
	assert.deepEqual( kept(), [ [ "Edited", "Orders" ] ] );
	keeper.drop( "orders" );
	assert.deepEqual( kept(), [] );
} );

test( "a refused write is reported until a later one succeeds", async ( context ) => {
	const { full } = fakeBrowser( context );
	const keeper   = new WorkingCopyKeeper();
	full.value     = true;
	keeper.touch( "new" );
	keeper.sync( page( view( "new", "First" ) ) );
	await settled();
	assert.equal( keeper.outcomes().get( "new" ), "failed" );

	full.value = false;
	keeper.touch( "new" );
	keeper.sync( page( view( "new", "Second" ) ) );
	assert.equal( keeper.outcomes().get( "new" ), "failed" );
	await settled();
	assert.equal( keeper.outcomes().get( "new" ), "stored" );
	assert.deepEqual( kept(), [ [ "Second", null ] ] );
	keeper.drop( "new" );
} );

test( "an edit made while the view was saved stays, now based on the saved version", async ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	keeper.touch( "orders" );
	keeper.sync( page( view( "orders", "Sent" ) ) );
	await settled();

	const sent      = view( "orders", "Sent" );
	keeper.saved( "orders", sent, "r2" );
	const meanwhile = { ...page( view( "orders", "Meanwhile" ) ), shown: [ sent ], revision: "r2" };
	keeper.sync( meanwhile );
	await settled();
	assert.deepEqual( kept(), [ [ "Meanwhile", "Sent" ] ] );

	keeper.saved( "orders", view( "orders", "Meanwhile" ), "r3" );
	keeper.sync( { ...meanwhile, shown: [ view( "orders", "Meanwhile" ) ] } );
	assert.deepEqual( kept(), [] );
} );

test( "a restored edit is stored under this page before the old entry goes", async ( context ) => {
	const { values, full } = fakeBrowser( context );
	// An entry another, closed page left.
	const mine             = storeViewWorkingCopy( { view: view( "orders", "Left" ), base: saved, revision: "r1" } );
	const theirs           = `${ mine.key.slice( 0, -36 ) }11111111-2222-4333-8444-555555555555`;
	values.set( theirs, values.get( mine.key )! );
	values.delete( mine.key );
	const origin           = { key: theirs, editId: mine.editId };
	const keeper           = new WorkingCopyKeeper();

	full.value = true;
	keeper.adopt( "orders", saved, "r1", origin );
	keeper.sync( page( view( "orders", "Left" ) ) );
	await settled();
	assert.equal( values.has( theirs ), true );
	assert.equal( keeper.outcomes().get( "orders" ), "failed" );

	full.value = false;
	keeper.touch( "orders" );
	keeper.sync( page( view( "orders", "Left, continued" ) ) );
	await settled();
	assert.equal( values.has( theirs ), false );
	assert.deepEqual( kept(), [ [ "Left, continued", "Orders" ] ] );
	keeper.drop( "orders" );
} );

test( "an edit that moves to another id takes its entry with it", async ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	keeper.touch( "overview" );
	keeper.sync( page( view( "overview", "Edited" ) ) );
	await settled();

	keeper.move( "overview", "overview-2" );
	keeper.sync( page( view( "overview-2", "Edited" ) ) );
	await settled();
	assert.deepEqual(
		listViewWorkingCopies().copies.map( ( copy ) => copy.view.id ),
		[ "overview-2" ]
	);
	keeper.drop( "overview-2" );
	assert.deepEqual( kept(), [] );
} );

test( "this page's entry is written again when something else removed it", async ( context ) => {
	const { values } = fakeBrowser( context );
	const keeper     = new WorkingCopyKeeper();
	keeper.touch( "orders" );
	keeper.sync( page( view( "orders", "Edited" ) ) );
	await settled();

	const [ copy ] = listViewWorkingCopies().copies;
	values.delete( copy.key );
	keeper.recover( copy.key );
	await settled();
	assert.deepEqual( kept(), [ [ "Edited", "Orders" ] ] );
	keeper.drop( "orders" );
} );

test( "the first edit fixes the saved version it started from", ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	assert.equal( keeper.holds( "orders" ), false );
	assert.equal( keeper.baseOf( "orders" ), undefined );

	keeper.touch( "orders", saved, "r1" );
	// The page has since taken over a newer saved version.
	keeper.touch( "orders", view( "orders", "Theirs" ), "r2" );
	keeper.touch( "new", null );
	assert.equal( keeper.holds( "orders" ), true );
	assert.equal( keeper.baseOf( "orders" ), saved );
	assert.equal( keeper.baseOf( "new" ), null );
} );

test( "a viewer's edit is never stored, also after storage is cleared", async ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	keeper.touch( "orders", saved, "r1" );
	keeper.sync( page( view( "orders", "Viewer's" ), false ) );
	keeper.recover( null );
	await settled();
	assert.deepEqual( kept(), [] );
	assert.equal( keeper.outcomes().size, 0 );
} );

test( "a stand-in's edit keeps its base when a recovered view takes its id", async ( context ) => {
	fakeBrowser( context );
	const keeper = new WorkingCopyKeeper();
	const fresh  = { persisted: new Set<string>(), revision: "r1", mayKeep: true };
	const draft  = view( "overview", "Edited stand-in" );
	keeper.touch( "overview", null, "r1" );
	keeper.sync( { ...fresh, drafts: { overview: draft }, shown: [ view( "overview" ) ] } );
	await settled();

	// The hidden saved view becomes openable and takes its id back; the edit moves to a new one.
	const recovered = view( "overview", "Recovered" );
	const moved     = { ...draft, id: "spare" };
	keeper.move( "overview", "spare" );
	keeper.sync( {
		...fresh,
		persisted: new Set( [ "overview" ] ),
		drafts: { overview: recovered, spare: moved },
		shown: [ recovered ],
	} );
	await settled();
	assert.equal( keeper.baseOf( "spare" ), null );
	assert.equal( keeper.holds( "overview" ), false );
	assert.deepEqual( kept(), [ [ "Edited stand-in", null ] ] );
	keeper.drop( "spare" );
} );
