import assert from "node:assert/strict";
import { test } from "node:test";
import {
	adoptedDrafts,
	decideViewDelete,
	decideViewSave,
	type ViewSave,
} from "@/features/dashboard/model/viewSave";
import {
	defaultTableForDataset,
	tableItem,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";

const dataset: DatasetDefinition = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

function view( id: string, name = id ): DashboardViewConfig {
	return { id, name, items: [ tableItem( defaultTableForDataset( dataset, `${ id }-table`, "full" ) ) ] };
}

// A view this device cannot open: its dataset is somewhere else.
function hidden( id: string ): DashboardViewConfig {
	const table = tableItem( defaultTableForDataset( { ...dataset, id: "elsewhere" }, `${ id }-table`, "full" ) );
	return { id, name: id, items: [ table ] };
}

const canOpen = ( item: DashboardViewConfig ) =>
	item.items.every( ( table ) => table.kind === "table" && table.datasetId === "notes" );

function document( activeViewId: string, ...views: DashboardViewConfig[] ): DashboardConfig {
	return { version: 1, activeViewId, views };
}

function save(
	item: DashboardViewConfig,
	base: DashboardViewConfig | null,
	more: Partial<ViewSave> = {}
): ViewSave {
	return { view: item, base, standIns: [], ...more };
}

function written( decision: ReturnType<typeof decideViewSave> | ReturnType<typeof decideViewDelete> ) {
	assert.equal( decision.kind, "write" );
	return ( decision as { config: DashboardConfig } ).config;
}

test( "a view the latest document already holds is acknowledged without a write", () => {
	const latest = document( "a", view( "a", "Mine" ) );
	assert.deepEqual( decideViewSave( latest, save( view( "a", "Mine" ), view( "a" ) ), canOpen ), {
		kind: "acknowledged",
	} );
} );

test( "an unchanged target is replaced in place and becomes the saved active view", () => {
	const latest = document( "a", view( "a" ), view( "b", "Newer B" ), hidden( "h" ), view( "c" ) );
	const config = written( decideViewSave( latest, save( view( "b", "Mine" ), view( "b", "Newer B" ) ), canOpen ) );
	assert.equal( config.activeViewId, "b" );
	assert.deepEqual( config.views, [ view( "a" ), view( "b", "Mine" ), hidden( "h" ), view( "c" ) ] );
} );

test( "a new view is appended after every view that was there, hidden ones included", () => {
	const latest = document( "a", hidden( "h" ), view( "a" ) );
	const config = written( decideViewSave( latest, save( view( "new" ), null ), canOpen ) );
	assert.deepEqual( config.views, [ hidden( "h" ), view( "a" ), view( "new" ) ] );
	assert.equal( config.activeViewId, "new" );
} );

test( "a missing review field in another view survives a save exactly as stored", () => {
	const other  = view( "b" );
	const table  = other.items[ 0 ];
	assert.equal( table.kind, "table" );
	Object.assign( table, {
		reviewFieldIds: [ "review-gone" ],
		reviewFieldOrder: [ "review-gone" ],
		mobilePinnedFieldIds: [ "review-gone" ],
		preFilters: [
			{
				id: "p1",
				label: "Gone",
				enabled: true,
				conditions: [ { fieldId: "review-gone", operator: "contains", value: "x" } ],
			},
		],
	} );
	const before = JSON.stringify( other );
	const latest = document( "b", view( "a" ), other );
	const config = written( decideViewSave( latest, save( view( "a", "Mine" ), view( "a" ) ), canOpen ) );
	assert.equal( JSON.stringify( config.views[ 1 ] ), before );
} );

test( "a target changed since the base conflicts", () => {
	const latest = document( "a", view( "a", "Theirs" ) );
	assert.deepEqual( decideViewSave( latest, save( view( "a", "Mine" ), view( "a" ) ), canOpen ), {
		kind: "conflict",
		reason: "changed",
	} );
} );

test( "a deleted target conflicts, also when the whole document is gone", () => {
	const mine = save( view( "a", "Mine" ), view( "a" ) );
	for ( const latest of [ document( "b", view( "b" ) ), null ] ) {
		assert.deepEqual( decideViewSave( latest, mine, canOpen ), { kind: "conflict", reason: "deleted" } );
	}
} );

test( "a new view whose id another device saved conflicts", () => {
	const latest = document( "a", view( "a", "Theirs" ) );
	assert.deepEqual( decideViewSave( latest, save( view( "a", "Mine" ), null ), canOpen ), {
		kind: "conflict",
		reason: "idTaken",
	} );
} );

test( "a submission whose answer was lost counts as this page's own view", () => {
	const latest = document( "a", view( "a", "Sent" ) );
	const mine   = save( view( "a", "Sent and edited" ), null, { sent: view( "a", "Sent" ) } );
	assert.equal( written( decideViewSave( latest, mine, canOpen ) ).views[ 0 ].name, "Sent and edited" );
} );

test( "stand-ins are written only while no saved view can be opened", () => {
	const standIns = [ view( "overview" ) ];
	const first    = written( decideViewSave( null, save( view( "new" ), null, { standIns } ), canOpen ) );
	assert.deepEqual( first.views, [ view( "overview" ), view( "new" ) ] );

	const beside = written(
		decideViewSave( document( "h", hidden( "h" ) ), save( view( "new" ), null, { standIns } ), canOpen )
	);
	assert.deepEqual( beside.views, [ hidden( "h" ), view( "overview" ), view( "new" ) ] );

	const later = written(
		decideViewSave( document( "a", view( "a" ) ), save( view( "new" ), null, { standIns } ), canOpen )
	);
	assert.deepEqual( later.views, [ view( "a" ), view( "new" ) ] );
} );

test( "saving a stand-in writes it once", () => {
	const standIns = [ view( "overview" ) ];
	const config   = written( decideViewSave( null, save( view( "overview", "Mine" ), null, { standIns } ), canOpen ) );
	assert.deepEqual( config.views, [ view( "overview", "Mine" ) ] );
} );

test( "delete removes only the view the user saw, keeping order and hidden views", () => {
	const latest = document( "b", view( "a" ), hidden( "h" ), view( "b" ), view( "c", "Newer C" ) );
	const config = written( decideViewDelete( latest, { id: "b", seen: view( "b" ), preferred: "c" }, canOpen ) );
	assert.deepEqual( config.views, [ view( "a" ), hidden( "h" ), view( "c", "Newer C" ) ] );
	assert.equal( config.activeViewId, "c" );

	const other = written( decideViewDelete( latest, { id: "a", seen: view( "a" ), preferred: "gone" }, canOpen ) );
	assert.equal( other.activeViewId, "b" );
} );

test( "delete is refused for a changed view, and done for one already gone", () => {
	const latest = document( "a", view( "a", "Theirs" ), view( "b" ) );
	assert.deepEqual( decideViewDelete( latest, { id: "a", seen: view( "a" ) }, canOpen ), { kind: "changed" } );
	assert.deepEqual( decideViewDelete( latest, { id: "x", seen: view( "x" ) }, canOpen ), { kind: "gone" } );
	assert.deepEqual( decideViewDelete( null, { id: "a", seen: view( "a" ) }, canOpen ), { kind: "gone" } );
} );

test( "delete never leaves a document with no view this device can open", () => {
	for ( const latest of [ document( "a", view( "a" ) ), document( "a", view( "a" ), hidden( "h" ) ) ] ) {
		assert.deepEqual( decideViewDelete( latest, { id: "a", seen: view( "a" ) }, canOpen ), { kind: "last" } );
	}
} );

test( "adopting keeps edited drafts, even of deleted views, and the rest follow what is saved", () => {
	const same   = view( "same" );
	const drafts = {
		edited: view( "edited", "Mine" ),
		deleted: view( "deleted", "Mine" ),
		stale: view( "stale" ),
		removed: view( "removed" ),
		same,
	};
	const shown  = [ view( "edited", "Theirs" ), view( "stale", "Theirs" ), view( "same" ), view( "added" ) ];
	const next   = adoptedDrafts( drafts, shown, ( id ) => id === "edited" || id === "deleted" );
	assert.deepEqual( next, {
		edited: drafts.edited,
		stale: view( "stale", "Theirs" ),
		same,
		added: view( "added" ),
		deleted: drafts.deleted,
	} );
	assert.equal( next.same, same );
} );

test( "a save acknowledges only the generation it sent", () => {
	const sent   = view( "a", "Sent " );
	const saved  = view( "a", "Sent" );
	const edited = () => true;
	const write  = { from: "a", captured: sent, saved };
	assert.equal( adoptedDrafts( { a: sent }, [ saved ], edited, write ).a, saved );

	const newer = view( "a", "Sent and more" );
	assert.equal( adoptedDrafts( { a: newer }, [ saved ], edited, write ).a.name, "Sent and more" );
} );

test( "a view saved under another id takes its newer edit with it", () => {
	const write = { from: "a", captured: view( "a" ), saved: view( "spare" ) };
	const next  = adoptedDrafts( { a: view( "a", "Newer" ) }, [ view( "spare" ) ], () => true, write );
	assert.deepEqual( next, { spare: { ...view( "a", "Newer" ), id: "spare" } } );
} );
