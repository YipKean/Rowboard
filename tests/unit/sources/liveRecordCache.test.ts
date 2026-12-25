import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_IMPORT_RECORDS, SAVED_RECORD_HOURS } from "@/lib/datasets/contracts";
import {
	applySavedPage,
	isSavedDataset,
	mergeSavedPage,
	nextExpiry,
	retentionHours,
	unexpiredRecords,
	type SavedPage,
	type SavedRecord,
} from "@/features/sources/liveRecordCache";

const HOUR = 3_600_000;

function saved( ids: string[], savedAt = 1 ): SavedRecord[] {
	return ids.map( ( id ) => ( { record: { id }, savedAt } ) );
}

function ids( records: readonly SavedRecord[] ) {
	return records.map( ( entry ) => entry.record.id );
}

test( "a first page goes in front and replaces the copies it repeats", () => {
	const merged = mergeSavedPage(
		saved( [ "c", "d", "e" ] ),
		[ { id: "a" }, { id: "b" }, { id: "c" } ],
		"id",
		null,
		9
	);
	assert.deepEqual( ids( merged ), [ "a", "b", "c", "d", "e" ] );
	assert.deepEqual(
		merged.map( ( entry ) => entry.savedAt ),
		[ 9, 9, 9, 1, 1 ]
	);
} );

test( "an older page goes after the record its cursor continued from", () => {
	const merged = mergeSavedPage( saved( [ "a", "b", "x" ] ), [ { id: "c" }, { id: "x" } ], "id", "b", 9 );
	assert.deepEqual( ids( merged ), [ "a", "b", "c", "x" ] );
} );

test( "an older page whose anchor is gone goes at the end", () => {
	const merged = mergeSavedPage( saved( [ "a" ] ), [ { id: "y" } ], "id", "missing", 9 );
	assert.deepEqual( ids( merged ), [ "a", "y" ] );
} );

test( "the saved list keeps only the newest records up to the dataset bound", () => {
	const older  = saved( Array.from( { length: MAX_IMPORT_RECORDS }, ( _, index ) => `old-${ index }` ) );
	const merged = mergeSavedPage( older, [ { id: "new" } ], "id", null, 9 );
	assert.equal( merged.length, MAX_IMPORT_RECORDS );
	assert.equal( merged[ 0 ].record.id, "new" );
	assert.equal( merged.at( -1 )?.record.id, `old-${ MAX_IMPORT_RECORDS - 2 }` );
} );

test( "records expire after the retention hours, measured from when each was saved", () => {
	const now     = 100 * HOUR;
	const records = [
		{ record: { id: "fresh" }, savedAt: now - HOUR },
		{ record: { id: "edge" }, savedAt: now - 24 * HOUR },
		{ record: { id: "stale" }, savedAt: now - 30 * HOUR },
	];
	assert.deepEqual( ids( unexpiredRecords( records, 24, now ) ), [ "fresh" ] );
	assert.deepEqual( ids( unexpiredRecords( records, 48, now ) ), [ "fresh", "edge", "stale" ] );
	assert.equal( nextExpiry( records, 24 ), now - 30 * HOUR + 24 * HOUR );
	assert.equal( nextExpiry( [], 24 ), null );
} );

test( "retention hours fall back for missing or invalid values and stay in range", () => {
	assert.equal( retentionHours( undefined ), SAVED_RECORD_HOURS.fallback );
	assert.equal( retentionHours( Number.NaN ), SAVED_RECORD_HOURS.fallback );
	assert.equal( retentionHours( 2.5 ), SAVED_RECORD_HOURS.fallback );
	assert.equal( retentionHours( 0 ), SAVED_RECORD_HOURS.min );
	assert.equal( retentionHours( 10_000 ), SAVED_RECORD_HOURS.max );
	assert.equal( retentionHours( 48 ), 48 );
} );

test( "a stored entry is checked before it is used", () => {
	assert.equal( isSavedDataset( { datasetId: "d", sourceId: "s", records: saved( [ "a" ] ) } ), true );
	assert.equal(
		isSavedDataset( { datasetId: "d", sourceId: "s", records: [ { record: { id: "a" } } ] } ),
		false
	);
	assert.equal( isSavedDataset( { datasetId: "d", records: [] } ), false );
	assert.equal( isSavedDataset( null ), false );
} );

function page( change: Partial<SavedPage> ): SavedPage {
	return {
		sourceId: "s",
		datasetId: "d",
		recordIdField: "id",
		records: [],
		after: null,
		readAt: 10,
		...change,
	};
}

test( "a first page whose read started before the saved first page's is not saved", () => {
	const current = applySavedPage( undefined, page( { records: [ { id: "c" }, { id: "b" } ], readAt: 20 } ), 1 );
	assert.ok( current );
	assert.equal( applySavedPage( current, page( { records: [ { id: "b" }, { id: "a" } ], readAt: 10 } ), 2 ), null );
	const newer   = applySavedPage( current, page( { records: [ { id: "d" }, { id: "c" } ], readAt: 30 } ), 3 );
	assert.deepEqual( ids( newer?.records ?? [] ), [ "d", "c", "b" ] );
	assert.equal( newer?.firstReadAt, 30 );
} );

test( "an older page is saved whenever its read started, and keeps the first page's time", () => {
	const current = applySavedPage( undefined, page( { records: [ { id: "b" } ], readAt: 20 } ), 1 );
	const older   = applySavedPage(
		current ?? undefined,
		page( { records: [ { id: "a" } ], after: "b", readAt: 5 } ),
		2
	);
	assert.deepEqual( ids( older?.records ?? [] ), [ "b", "a" ] );
	assert.equal( older?.firstReadAt, 20 );
} );

test( "a dataset saved for another source starts over", () => {
	const other = { datasetId: "d", sourceId: "other", records: saved( [ "x" ] ), firstReadAt: 99 };
	const next  = applySavedPage( other, page( { records: [ { id: "a" } ], readAt: 10 } ), 1 );
	assert.deepEqual( ids( next?.records ?? [] ), [ "a" ] );
	assert.equal( next?.sourceId, "s" );
} );
