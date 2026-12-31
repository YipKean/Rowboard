import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultTableForDataset, tableItem, type DashboardViewConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { asNewView, restoresInPlace } from "@/features/dashboard/model/restoreView";

const dataset: DatasetDefinition = {
	id: "local-import",
	label: "Import",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

function view( name: string ): DashboardViewConfig {
	return { id: "orders", name, items: [ tableItem( defaultTableForDataset( dataset, "table", "full" ) ) ] };
}

test( "a kept edit of an unchanged saved view comes back under its own id", () => {
	const base = view( "Orders" );
	assert.equal(
		restoresInPlace( base, { saved: view( "Orders" ), shown: view( "Orders" ), hidden: false } ),
		true
	);
	assert.equal(
		restoresInPlace( base, { saved: base, shown: base, draft: view( "Orders" ), hidden: false } ),
		true
	);
} );

test( "it comes back beside a saved view that changed, was deleted or has other edits here", () => {
	const base  = view( "Orders" );
	const newer = view( "Orders, renamed elsewhere" );
	assert.equal( restoresInPlace( base, { saved: newer, shown: newer, hidden: false } ), false );
	assert.equal( restoresInPlace( base, { hidden: false } ), false );
	assert.equal(
		restoresInPlace( base, { saved: base, shown: base, draft: view( "Edited here" ), hidden: false } ),
		false
	);
	assert.equal( restoresInPlace( base, { hidden: true } ), false );
} );

test( "a kept new view needs a free id", () => {
	assert.equal( restoresInPlace( null, { hidden: false } ), true );
	assert.equal( restoresInPlace( null, { saved: view( "Taken" ), hidden: false } ), false );
	assert.equal( restoresInPlace( null, { draft: view( "Made here" ), hidden: false } ), false );
	// A stand-in that was never saved does not hold the id, unless it was edited.
	assert.equal( restoresInPlace( null, { shown: view( "Overview" ), hidden: false } ), true );
	assert.equal( restoresInPlace( null, { hidden: true } ), false );
} );

test( "a copy shares no id with the view it was made from", () => {
	const source = view( "Orders" );
	const copy   = asNewView( source, "Orders copy" );
	assert.equal( copy.name, "Orders copy" );
	assert.notEqual( copy.id, source.id );
	assert.notEqual( copy.items[ 0 ].id, source.items[ 0 ].id );
	assert.equal( source.items[ 0 ].id, "table" );
} );
