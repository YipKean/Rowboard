import assert from "node:assert/strict";
import { test } from "node:test";
import { ViewHistory } from "@/features/dashboard/controllers/viewHistory";
import {
	defaultTableForDataset,
	tableItem,
	type DashboardTableItem,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";

const dataset: DatasetDefinition = {
	id: "local-import",
	label: "Import",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

const table = tableItem( defaultTableForDataset( dataset, "orders-table", "full" ) );

// The one column's width stands for the layout: every width is a different one.
function view( width: number, title = table.title, name = "Orders" ): DashboardViewConfig {
	const fields = [ { ...table.fields[ 0 ], width } ];
	return { id: "orders", name, items: [ { ...table, title, fields } ] };
}

function width( drafts: DashboardViewConfig ) {
	return ( drafts.items[ 0 ] as DashboardTableItem ).fields[ 0 ].width;
}

// Shows the history one draft after another, as the page does after each edit of the user's.
function session() {
	const history = new ViewHistory();
	let current   = view( 100 );
	history.observe( { orders: current }, 0 );
	const show    = ( next: DashboardViewConfig, at: number ) => {
		history.edited( "orders" );
		current = next;
		history.observe( { orders: current }, at );
	};
	const undo    = () => {
		const items = history.undo( current );
		if ( !items ) {
			return false;
		}
		show( { ...current, items }, 0 );
		return true;
	};
	return { history, show, undo, current: () => current };
}

test( "edits closer than a pause are taken back together", () => {
	const { show, undo, current } = session();
	show( view( 200 ), 0 );
	show( view( 300 ), 1499 );
	show( view( 400 ), 2999 );
	assert.equal( undo(), true );
	assert.equal( width( current() ), 300 );
	assert.equal( undo(), true );
	assert.equal( width( current() ), 100 );
	assert.equal( undo(), false );
} );

test( "twenty batches are kept", () => {
	const { show, undo, current } = session();
	for ( let step = 1; step <= 29; step++ ) {
		show( view( 100 + step * 10 ), step * 2000 );
	}
	let taken                     = 0;
	while ( undo() ) {
		taken++;
	}
	assert.equal( taken, 20 );
	assert.equal( width( current() ), 190 );
} );

test( "a rename is no step, and taking back a layout keeps today's names", () => {
	const { history, show, undo, current } = session();
	show( view( 100, table.title, "Renamed" ), 0 );
	show( view( 100, "Sales", "Renamed" ), 5000 );
	assert.equal( history.undoable().size, 0 );
	show( view( 600, "Sales", "Renamed" ), 10_000 );
	show( view( 600, "Late sales", "Renamed" ), 15_000 );
	assert.equal( undo(), true );
	assert.equal( width( current() ), 100 );
	assert.equal( current().name, "Renamed" );
	assert.equal( ( current().items[ 0 ] as DashboardTableItem ).title, "Late sales" );
} );

test( "another device's version ends the history, and the saved form of this one does not", () => {
	const { history, show } = session();
	show( view( 200 ), 0 );
	history.observe( { orders: view( 200 ) }, 100 );
	assert.equal( history.undoable().has( "orders" ), true );
	history.observe( { orders: view( 500 ) }, 200 );
	assert.equal( history.undoable().size, 0 );
} );

test( "a deleted view takes its history with it", () => {
	const { history, show, current } = session();
	show( view( 200 ), 0 );
	history.observe( {}, 100 );
	assert.equal( history.undoable().size, 0 );
	assert.equal( history.undo( current() ), null );
} );
