import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationSchema } from "@/features/notifications/notificationSchema";
import { cardNeed, sharedDemand, type ReadNeed } from "@/features/dashboard/charts/chartDemand";
import { readChartRecords, prefixFor } from "@/features/dashboard/charts/readChartRecords";
import type { DatasetBinding, DatasetSession } from "@/lib/datasets/contracts";

const dataset                 = {
	...notificationSchema,
	id: "receipts",
	capabilities: { ...notificationSchema.capabilities, newestFirstBy: "receivedAt" },
};
const binding: DatasetBinding = { dataset, sourceId: "phone", authentication: "none" };
const zone                    = "UTC";
const today                   = "2026-12-29";
const period                  = { fieldId: "receivedAt", operator: "pastDays" as const, value: 30 };
const dated                   = cardNeed( binding, [ period ], zone, today );
const posted                  = cardNeed( binding, [ { ...period, fieldId: "postedAt" } ], zone, today );
const plain                   = cardNeed( binding, [], zone, today );

function fixture( total: number, boundary = Infinity ) {
	let calls                     = 0;
	const session: DatasetSession = {
		async read( request ) {
			calls++;
			assert.deepEqual( request.filters, [] );
			const start = Number( request.cursor );
			const end   = Math.min( start + request.limit, total );
			return {
				records: Array.from( { length: end - start }, ( _, offset ) => ( {
					receiptId: String( start + offset ),
					receivedAt: ( start + offset < boundary ? "2026-11-30" : "2026-11-29" ) + "T12:00:00Z",
				} ) ),
				nextCursor: end === total ? null : String( end ),
			};
		},
	};
	return {
		calls: () => calls,
		read: ( needs: ReadNeed[] ) => readChartRecords( session, dataset, new AbortController().signal, needs ),
	};
}

test( "five dated cards share one chain while an undated chart keeps its own prefix", async () => {
	const cards  = Array.from( { length: 5 }, () => ( { datasetId: dataset.id, filters: [ period ] } ) );
	const demand = sharedDemand(
		new Map( [ [ dataset.id, binding ] ] ),
		new Map( [ [ dataset.id, undefined ] ] ),
		cards,
		zone,
		today
	);
	const needs  = demand.get( dataset.id )!;
	assert.equal( needs.length, 2 );
	assert.equal( dated.bound?.start, "2026-11-30" );
	const source = fixture( 5001, 1100 );
	const read   = await source.read( needs );
	assert.equal( source.calls(), 12 );
	assert.equal( read.records.length, 1200 );
	assert.equal( prefixFor( read, plain ).length, 1000 );
	assert.equal( prefixFor( read, plain ).extent.stop, "cap" );
	assert.equal( prefixFor( read, dated ).extent.stop, "boundary" );
} );

test( "an early card boundary does not shorten an unbounded chart", async () => {
	const source = fixture( 1001, 100 );
	const read   = await source.read( [ plain, dated ] );
	assert.equal( source.calls(), 10 );
	assert.equal( prefixFor( read, dated ).length, 200 );
	assert.equal( prefixFor( read, dated ).extent.stop, "boundary" );
	assert.equal( prefixFor( read, plain ).extent.stop, "cap" );
} );

test( "Posted never proves a boundary and exact exhaustion differs from a capped read", async () => {
	for ( const total of [ 1000, 1001, 5000, 5001 ] ) {
		const source = fixture( total, 10 );
		const read   = await source.read( [ plain, posted ] );
		assert.equal( source.calls(), Math.min( 50, Math.ceil( total / 100 ) ) );
		assert.equal( prefixFor( read, posted ).extent.stop, total > 5000 ? "cap" : "end" );
		assert.equal( prefixFor( read, plain ).extent.stop, total > 1000 ? "cap" : "end" );
	}
} );

test( "saved and imported datasets cannot widen, and exclusive After advances the Received boundary", () => {
	assert.deepEqual( cardNeed( { ...binding, savedAt: "2026-12-29" }, [ period ], zone, today ), plain );
	assert.deepEqual(
		cardNeed(
			{
				...binding,
				dataset: { ...dataset, capabilities: { ...dataset.capabilities, refresh: false } },
			},
			[ period ],
			zone,
			today
		),
		plain
	);
	assert.equal(
		cardNeed(
			binding,
			[ period, { fieldId: "receivedAt", operator: "after", value: "2026-12-01" } ],
			zone,
			today
		).bound?.start,
		"2026-12-02"
	);
} );
test( "one overlapping head replaces values once, retaining tail and cap, without touching the previous answer", async () => {
	const initial                 = await fixture( 1001 ).read( [ plain ] );
	const before                  = structuredClone( initial );
	let calls                     = 0;
	const fresh                   = { receiptId: "new", receivedAt: "2026-12-29T00:00:00Z" };
	const session: DatasetSession = {
		async read() {
			calls++;
			return { records: [ fresh, { ...initial.records[ 0 ], processedAmount: 55 } ], nextCursor: "head" };
		},
	};
	const next                    = await readChartRecords(
		session,
		dataset,
		new AbortController().signal,
		[ plain ],
		undefined,
		initial
	);
	assert.equal( calls, 1 );
	assert.equal( next.records.length, 1000 );
	assert.equal( next.records[ 1 ].processedAmount, 55 );
	assert.equal( next.records[ 2 ].receiptId, "1" );
	assert.equal( next.extent.cursor, initial.extent.cursor );
	assert.equal( next.extent.stop, "cap" );
	assert.deepEqual( initial, before );
} );

test( "disjoint refresh rebuilds from a new cursor and cancellation discards a deferred reply", async () => {
	const initial                    = await fixture( 1000 ).read( [ plain ] );
	const calls: ( string | null )[] = [];
	const session: DatasetSession    = {
		async read( request ) {
			calls.push( request.cursor );
			return {
				records: [ { receiptId: request.cursor ?? "first" } ],
				nextCursor: request.cursor ? null : "second",
			};
		},
	};
	const controller                 = new AbortController();
	const next                       = await readChartRecords( session, dataset, controller.signal, [ plain ], undefined, initial );
	assert.deepEqual( calls, [ null, "second" ] );
	assert.deepEqual(
		next.records.map( ( r ) => r.receiptId ),
		[ "first", "second" ]
	);
	const pending                    = readChartRecords( session, dataset, controller.signal, [ plain ], undefined, initial );
	controller.abort();
	await assert.rejects( pending );
	assert.equal( initial.records.length, 1000 );
} );

test( "a generic snapshot can return all 1000 records in one page", async () => {
	const snapshot = {
		...dataset,
		capabilities: { ...dataset.capabilities, refresh: false, newestFirstBy: undefined },
	};
	const records  = Array.from( { length: 1000 }, ( _, i ) => ( { receiptId: String( i ) } ) );
	const result   = await readChartRecords(
		{ read: async () => ( { records, nextCursor: null } ) },
		snapshot,
		new AbortController().signal,
		[ plain ]
	);
	assert.equal( result.records.length, 1000 );
	assert.equal( result.partial, false );
} );

for ( const need of [ plain, posted ] ) {
	test( `a ${ need.cap } record cap stays partial across consecutive overlapping refreshes`, async () => {
		let count                     = need.cap;
		const signal                  = new AbortController().signal;
		const session: DatasetSession = {
			async read( { cursor, limit } ) {
				const end = cursor === null ? count : Number( cursor );
				const ids = Array.from( { length: Math.min( end, limit ) }, ( _, i ) => end - i - 1 );
				return {
					records: ids.map( ( id ) => ( { receiptId: String( id ) } ) ),
					nextCursor: ids.at( -1 ) ? String( ids.at( -1 ) ) : null,
				};
			},
		};
		const read                    = ( previous?: Awaited<ReturnType<typeof readChartRecords>> ) =>
			readChartRecords( session, dataset, signal, [ need ], undefined, previous );
		const exact                   = await read();
		assert.equal( exact.records.length, need.cap );
		assert.equal( exact.extent.stop, "end" );
		assert.equal( exact.partial, false );
		// A newly inserted row moves the head while existing cursors still identify the same tail.
		count++;
		const first                   = await read( exact );
		const second                  = await read( first );
		for ( const refreshed of [ first, second ] ) {
			assert.equal( refreshed.records.length, need.cap );
			assert.equal( refreshed.extent.stop, "cap" );
			assert.equal( refreshed.partial, true );
		}
	} );
}
