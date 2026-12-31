import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
	readPinnedViews,
	withAlsoPinned,
	withShownPins,
	writePinnedViews,
} from "@/features/dashboard/persistence/pinnedViews";

const key = "general-data-dashboard.pinned-views.v1";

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
			getItem: ( name: string ) => values.get( name ) ?? null,
			setItem: ( name: string, value: string ) => {
				if ( full.value ) {
					throw new DOMException( "Full", "QuotaExceededError" );
				}
				values.set( name, value );
			},
			removeItem: ( name: string ) => values.delete( name ),
		},
	} );
	return { values, full };
}

test( "no stored pins differ from none pinned", ( context ) => {
	const { values } = fakeBrowser( context );
	assert.equal( readPinnedViews(), null );
	writePinnedViews( [] );
	assert.deepEqual( readPinnedViews(), [] );
	values.set( key, "{not json" );
	assert.equal( readPinnedViews(), null );
	values.set( key, JSON.stringify( { a: 1 } ) );
	assert.equal( readPinnedViews(), null );
} );

test( "stored pins keep their order, once each", ( context ) => {
	const { values } = fakeBrowser( context );
	values.set( key, JSON.stringify( [ "b", "a", "b", 4, "a" ] ) );
	assert.deepEqual( readPinnedViews(), [ "b", "a" ] );
} );

test( "a browser that refuses the write is not an error", ( context ) => {
	const { full } = fakeBrowser( context );
	full.value     = true;
	assert.doesNotThrow( () => writePinnedViews( [ "a" ] ) );
	assert.equal( readPinnedViews(), null );
} );

test( "changing the pins on screen leaves the ids that are not shown where they were", () => {
	const all = [ "a", "hidden", "b", "c" ];
	// Unpin, pin and reorder, as the view picker reports them.
	assert.deepEqual( withShownPins( all, [ "a", "b", "c" ], [ "a", "c" ] ), [ "a", "hidden", "c" ] );
	assert.deepEqual( withShownPins( all, [ "a", "b", "c" ], [ "a", "b", "c", "d" ] ), [
		"a",
		"hidden",
		"b",
		"c",
		"d",
	] );
	assert.deepEqual( withShownPins( all, [ "a", "b", "c" ], [ "c", "a", "b" ] ), [ "c", "hidden", "a", "b" ] );
} );

test( "a view saved under a new id is pinned beside the old one", () => {
	assert.deepEqual( withAlsoPinned( [ "a", "b" ], "a", "copy" ), [ "a", "copy", "b" ] );
	const unpinned = [ "b" ];
	assert.equal( withAlsoPinned( unpinned, "a", "copy" ), unpinned );
	const already  = [ "a", "copy" ];
	assert.equal( withAlsoPinned( already, "a", "copy" ), already );
} );
