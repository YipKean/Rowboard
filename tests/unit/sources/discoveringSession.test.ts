import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetDefinition, DatasetPage, DatasetRecord, DatasetSession } from "@/lib/datasets/contracts";
import { cachedEffectiveDefinition, conformRecord, EMPTY_FIELD_MAPPING } from "@/lib/datasets/fieldDiscovery";
import { discoveringSession } from "@/features/sources/discoveringSession";
import { observeInto, type MappingMap } from "@/features/sources/sourceFieldSync";
import type { FieldObserver } from "@/features/sources/useSourceFieldDiscovery";

const base: DatasetDefinition = {
	id: "demo",
	label: "Demo",
	recordId: "id",
	fields: [ { id: "id", label: "ID", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: true, pagination: true, refresh: true },
};

function createObserver() {
	let mappings: MappingMap          = new Map();
	const observed: DatasetRecord[][] = [];
	const observer: FieldObserver     = {
		observe( datasetId, records ) {
			observed.push( records );
			mappings = observeInto( mappings, datasetId, records, base.fields ).mappings;
		},
		conform( datasetId, record ) {
			return conformRecord(
				record,
				cachedEffectiveDefinition( base, mappings.get( datasetId ) ?? EMPTY_FIELD_MAPPING )
			);
		},
	};
	return { observer, observed };
}

function fakeSession( pages: DatasetRecord[][] ): DatasetSession {
	let index = 0;
	return {
		read: async (): Promise<DatasetPage> => ( { records: pages[ index++ ], nextCursor: null } ),
		readDetail: async () => pages[ index++ ][ 0 ],
	};
}

const request = { limit: 10, cursor: null, filters: [] };

test( "a read observes first, then returns records conformed to what was published", async () => {
	const { observer } = createObserver();
	const session      = discoveringSession(
		fakeSession( [ [ { id: "1", "@n": 4 } ], [ { id: "2", "@n": "x" } ] ] ),
		"demo",
		observer
	);
	const first        = await session.read( request, new AbortController().signal );
	assert.equal( first.records[ 0 ][ "@n" ], 4 );
	const second       = await session.read( request, new AbortController().signal );
	assert.equal( second.records[ 0 ][ "@n" ], null );
	assert.deepEqual( second.records[ 0 ][ "@" ], { "@n": "x" } );
} );

test( "an aborted read does not observe", async () => {
	const { observer, observed } = createObserver();
	const controller             = new AbortController();
	const inner                  = fakeSession( [ [ { id: "1", "@n": 4 } ] ] );
	const session                = discoveringSession(
		{
			...inner,
			read: async ( ...args ) => {
				const page = await inner.read( ...args );
				controller.abort( new Error( "superseded" ) );
				return page;
			},
		},
		"demo",
		observer
	);
	await assert.rejects( session.read( request, controller.signal ), { message: "superseded" } );
	assert.equal( observed.length, 0 );
} );

test( "a detail read observes and conforms the one record, and close passes through", async () => {
	const { observer, observed } = createObserver();
	let closed                   = false;
	const session                = discoveringSession(
		{ ...fakeSession( [ [ { id: "1", "@tags": [ 1 ] } ] ] ), close: () => ( closed = true ) },
		"demo",
		observer
	);
	const record                 = await session.readDetail!( "1", new AbortController().signal );
	assert.deepEqual( record[ "@tags" ], [ 1 ] );
	assert.equal( observed.length, 1 );
	session.close?.();
	assert.equal( closed, true );
} );
