import assert from "node:assert/strict";
import { test } from "node:test";
import { readTableWindow } from "@/lib/dashboard/readTableWindow";
import { readBound } from "@/lib/dashboard/orderedRead";
import type {
	DatasetDefinition,
	DatasetPage,
	DatasetReadRequest,
	DatasetSession,
} from "@/lib/datasets/contracts";
const dataset: DatasetDefinition  = {
	id: "receipts",
	label: "Receipts",
	recordId: "receiptId",
	fields: [
		{ id: "receiptId", label: "ID", type: "text" },
		{ id: "receivedAt", label: "Received", type: "date" },
	],
	capabilities: {
		newestFirstBy: "receivedAt",
		filters: { packageName: [ "equals" ] },
		sorting: [],
		refresh: true,
		details: false,
		pagination: true,
	},
};
const binding                     = { dataset, sourceId: "fixture", authentication: "read-token" as const };
const conditions                  = [ { fieldId: "receivedAt", operator: "lastMonth" as const } ];
const zone                        = "Asia/Kuala_Lumpur",
	today = "2027-01-12";
const bound                       = readBound( binding, conditions, zone, today );
const request: DatasetReadRequest = {
	cursor: null,
	limit: 50,
	filters: [ { fieldId: "packageName", operator: "equals", value: "fixture" } ],
};
const signal                      = new AbortController().signal;
const row                         = ( receiptId: number, receivedAt = "2027-01-09T00:00:00Z" ) => ( {
	receiptId: String( receiptId ),
	receivedAt,
} );
const previous                    = { records: [ row( 3 ), row( 2 ), row( 1, "2026-11-20T00:00:00Z" ) ], nextCursor: "tail" };
test( "overlap keeps the old cursor and prefers fresh fields", async () => {
	const fresh   = { ...row( 3 ), title: "corrected" };
	const session = { read: async () => ( { records: [ row( 4 ), fresh ], nextCursor: "new" } ) };
	const result  = await readTableWindow( session, dataset, signal, request, "background", previous, bound );
	assert.ok( result );
	assert.deepEqual( result.records, [ row( 4 ), fresh, ...previous.records.slice( 1 ) ] );
	assert.equal( result.nextCursor, "tail" );
} );
test( "disjoint head is built separately, deduplicated and swapped only after successful refill", async () => {
	const original                = structuredClone( previous );
	let failed                    = true;
	const session: DatasetSession = {
		async read( { filters, cursor } ) {
			assert.deepEqual( filters, request.filters );
			if ( !cursor ) {
				return { records: [ row( 6 ), row( 5 ) ], nextCursor: "more" };
			}
			if ( failed ) {
				throw Error( "offline" );
			}
			return { records: [ row( 5 ), row( 4 ) ], nextCursor: null };
		},
	};
	const refresh                 = () => readTableWindow( session, dataset, signal, request, "background", previous, bound );
	await assert.rejects( refresh(), /offline/ );
	assert.deepEqual( previous, original );
	failed                        = false;
	const result                  = await refresh();
	assert.ok( result );
	assert.deepEqual( result.records, [ row( 6 ), row( 5 ), row( 4 ) ] );
	assert.equal( result.nextCursor, null );
} );
test( "stop at a thousand current month receipts then continue manually beyond the cap", async () => {
	let reads                     = 0;
	const session: DatasetSession = {
		async read( { cursor, limit, filters } ) {
			reads++;
			assert.deepEqual( filters, request.filters );
			const start = Number( cursor );
			return {
				records: Array.from( { length: limit }, ( _, i ) => row( start + i ) ),
				nextCursor: String( start + limit ),
			};
		},
	};
	const result                  = await readTableWindow(
		session,
		dataset,
		signal,
		request,
		"manual",
		{ records: [], nextCursor: null },
		bound
	);
	assert.ok( result );
	assert.deepEqual( [ result.records.length, result.nextCursor, reads ], [ 1000, "1000", 20 ] );
	const more                    = await readTableWindow(
		session,
		dataset,
		signal,
		{ ...request, cursor: result.nextCursor },
		"older",
		result,
		bound
	);
	assert.ok( more );
	assert.deepEqual( [ more.records.length, more.nextCursor, reads ], [ 1050, "1050", 21 ] );
} );
test( "a growing overlapping head is deferred at the cap and after manual continuation", async () => {
	for ( const size of [ 1000, 1050 ] ) {
		const window   = {
			records: Array.from( { length: size }, ( _, i ) => row( size - i ) ),
			nextCursor: "retained",
		};
		const snapshot = structuredClone( window );
		for ( const arrivals of [ 1, 2 ] ) {
			const session = {
				async read( { cursor }: DatasetReadRequest ) {
					assert.equal( cursor, null );
					return {
						records: Array.from( { length: 50 }, ( _, i ) => row( size + arrivals - i ) ),
						nextCursor: "new",
					};
				},
			};
			assert.equal(
				await readTableWindow( session, dataset, signal, request, "background", window, bound ),
				null
			);
			assert.deepEqual( window, snapshot );
		}
	}
} );

test( "an overlapping head still updates existing records at the cap", async () => {
	const window  = { records: Array.from( { length: 1000 }, ( _, i ) => row( 1000 - i ) ), nextCursor: "retained" };
	const updated = { ...window.records[ 0 ], title: "Corrected" };
	const session = {
		read: async () => ( { records: [ updated, ...window.records.slice( 1, 50 ) ], nextCursor: "new" } ),
	};
	const result  = await readTableWindow( session, dataset, signal, request, "background", window, bound );
	assert.deepEqual( result, {
		records: [ updated, ...window.records.slice( 1 ) ],
		nextCursor: "retained",
		partial: false,
	} );
} );

test( "saved partial records and unsupported filters cannot drive a fill", async () => {
	assert.equal( readBound( { ...binding, savedAt: today }, conditions, zone, today ), undefined );
	assert.equal( readBound( binding, [], zone, today ), undefined );
	const saved: DatasetPage = { records: [ row( 4 ) ], nextCursor: null, partial: true };
	const result             = await readTableWindow(
		{ read: async () => saved },
		dataset,
		signal,
		request,
		"manual",
		previous
	);
	assert.deepEqual( result, saved );
} );
test( "a filter change aborts a late continuation even if its provider ignores cancellation", async () => {
	const controller = new AbortController();
	const session    = {
		async read() {
			controller.abort();
			return previous;
		},
	};
	await assert.rejects(
		readTableWindow(
			session,
			dataset,
			controller.signal,
			request,
			"fill",
			{ records: [ row( 5 ) ], nextCursor: "more" },
			bound
		),
		{ name: "AbortError" }
	);
} );

test( "a snapshot returns the entire list despite the live page limit", async () => {
	const saved  = { records: Array.from( { length: 75 }, ( _, index ) => row( index ) ), nextCursor: null };
	const result = await readTableWindow(
		{ read: async () => saved },
		dataset,
		signal,
		request,
		"manual",
		previous
	);
	assert.ok( result );
	assert.equal( result.records.length, 75 );
} );
