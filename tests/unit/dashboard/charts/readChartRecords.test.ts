import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	DatasetDefinition,
	DatasetPage,
	DatasetReadRequest,
	DatasetSession,
} from "@/lib/datasets/contracts";
import { readChartRecords } from "@/features/dashboard/charts/readChartRecords";

const dataset: DatasetDefinition = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: true, refresh: false },
};

// A session holding `total` records, served `pageSize` at a time.
function fakeSession( total: number, extra: Partial<DatasetPage> = {} ) {
	const requests: DatasetReadRequest[] = [];
	let inFlight                         = 0;
	let overlapped                       = false;
	const session: DatasetSession        = {
		async read( request ) {
			requests.push( request );
			inFlight    += 1;
			overlapped ||= inFlight > 1;
			await Promise.resolve();
			inFlight    -= 1;
			const start  = request.cursor === null ? 0 : Number( request.cursor );
			const end    = Math.min( start + request.limit, total );
			return {
				records: Array.from( { length: end - start }, ( _, index ) => ( { id: `r${ start + index }` } ) ),
				nextCursor: end < total ? String( end ) : null,
				...extra,
			};
		},
	};
	return { session, requests, overlapped: () => overlapped };
}

test( "pages are read in order until the cursor ends", async () => {
	const { session, requests, overlapped } = fakeSession( 120 );
	const read                              = await readChartRecords( session, dataset, new AbortController().signal, 1000 );
	assert.equal( read.records.length, 120 );
	assert.equal( read.partial, false );
	assert.deepEqual(
		requests.map( ( request ) => [ request.limit, request.cursor, request.filters ] ),
		[
			[ 50, null, [] ],
			[ 50, "50", [] ],
			[ 50, "100", [] ],
		]
	);
	assert.equal( overlapped(), false );
} );

test( "the cap stops the read and marks it partial when more remain", async () => {
	const { session, requests } = fakeSession( 5000 );
	const read                  = await readChartRecords( session, dataset, new AbortController().signal, 1000 );
	assert.equal( read.records.length, 1000 );
	assert.equal( read.partial, true );
	assert.equal( requests.length, 20 );
} );

test( "a source of exactly the cap is complete, and a partial page stays partial", async () => {
	const exact   = await readChartRecords(
		fakeSession( 1000 ).session,
		dataset,
		new AbortController().signal,
		1000
	);
	assert.deepEqual( [ exact.records.length, exact.partial ], [ 1000, false ] );
	const flagged = await readChartRecords(
		fakeSession( 10, { partial: true } ).session,
		dataset,
		new AbortController().signal,
		1000
	);
	assert.deepEqual( [ flagged.records.length, flagged.partial ], [ 10, true ] );
} );

test( "an empty page that still offers a cursor ends the read as partial", async () => {
	let reads                   = 0;
	const stuck: DatasetSession = {
		read: async () => {
			reads += 1;
			return { records: [], nextCursor: "again" };
		},
	};
	const read                  = await readChartRecords( stuck, dataset, new AbortController().signal, 1000 );
	assert.deepEqual( [ read.records.length, read.partial, reads ], [ 0, true, 1 ] );
} );

test( "an aborted read rejects and an invalid page is refused", async () => {
	const controller                = new AbortController();
	const { session }               = fakeSession( 500 );
	const pending                   = readChartRecords( session, dataset, controller.signal, 1000 );
	controller.abort();
	await assert.rejects( pending );
	const duplicate: DatasetSession = {
		read: async () => ( { records: [ { id: "x" }, { id: "x" } ], nextCursor: null } ),
	};
	await assert.rejects( readChartRecords( duplicate, dataset, new AbortController().signal, 1000 ), {
		code: "invalid-response",
	} );
} );

test( "a truncated prior read without a cursor cannot imply fresh exhaustion", async () => {
	const signal = new AbortController().signal;
	const first  = await readChartRecords(
		{ read: async () => ( { records: [ { id: "a" }, { id: "b" } ], nextCursor: null } ) },
		dataset,
		signal,
		1
	);
	assert.deepEqual( [ first.extent.stop, first.extent.cursor ], [ "cap", null ] );
	const fresh  = await readChartRecords(
		{ read: async () => ( { records: [ { id: "a" } ], nextCursor: "more" } ) },
		dataset,
		signal,
		1,
		undefined,
		first
	);
	assert.deepEqual( [ fresh.extent.stop, fresh.extent.cursor, fresh.partial ], [ "cap", "more", true ] );
} );
