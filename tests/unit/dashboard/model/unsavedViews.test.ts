import assert from "node:assert/strict";
import { test } from "node:test";
import { tableItem, type DashboardViewConfig } from "@/lib/dashboard/contracts";
import { reconcileViewFields } from "@/features/dashboard/model/reconcileView";
import { losesViewEdits } from "@/features/dashboard/model/unsavedViews";

// A view that still lists a review field which has since been deleted.
const stale: DashboardViewConfig = {
	id: "view",
	name: "Stale",
	items: [
		tableItem( {
			id: "table",
			title: "Table",
			datasetId: "demo",
			span: "half",
			fields: [],
			reviewFieldIds: [ "review-gone" ],
			filters: [],
			visibleRows: 10,
			refreshSeconds: 60,
		} ),
	],
};
const cleanUp                    = ( view: DashboardViewConfig ) => reconcileViewFields( view, new Map() );

test( "a draft that matches its saved view loses nothing, stale fields or not", () => {
	assert.equal( losesViewEdits( [ stale ], [ stale ], cleanUp ), false );
	assert.equal( losesViewEdits( [ cleanUp( stale ) ], [ cleanUp( stale ) ], cleanUp ), false );
} );

test( "a difference that only field cleanup makes is not an edit", () => {
	// Saving another view stores this one cleaned up, while its draft stays as it was loaded.
	assert.equal( losesViewEdits( [ stale ], [ cleanUp( stale ) ], cleanUp ), false );
} );

test( "an edit, or a view that was never saved, would be lost", () => {
	const renamed = { ...stale, name: "Renamed" };
	assert.equal( losesViewEdits( [ renamed ], [ stale ], cleanUp ), true );
	assert.equal( losesViewEdits( [ renamed ], [ cleanUp( stale ) ], cleanUp ), true );
	assert.equal( losesViewEdits( [ { ...stale, id: "new" } ], [ stale ], cleanUp ), true );
	assert.equal( losesViewEdits( [ stale, renamed ], [ stale ], cleanUp ), true );
} );
