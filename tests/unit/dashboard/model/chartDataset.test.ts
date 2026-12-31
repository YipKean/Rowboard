import assert from "node:assert/strict";
import { notificationSchema } from "@/features/notifications/notificationSchema";
import { test } from "node:test";
import { calculateChart, filterChartRecords } from "@/lib/charts/chartCalculations";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { ReviewField } from "@/features/dashboard/review/model/reviewState";
import { chartDatasetFor, chartRecordsFor } from "@/features/dashboard/model/chartDataset";
import type { ReviewReader } from "@/features/dashboard/model/tableRecords";

const dataset: DatasetDefinition = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [
		{ id: "id", label: "Id", type: "text" },
		{ id: "title", label: "Title", type: "text" },
		{ id: "seen", label: "Seen", type: "date", format: "datetime" },
		{ id: "epoch", label: "Epoch", type: "date", format: "epoch-ms" },
		{ id: "size", label: "Size", type: "number" },
		{ id: "done", label: "Done", type: "boolean" },
		{ id: "raw", label: "Raw", type: "json" },
		{ id: "body", label: "Body", type: "text", detailOnly: true },
		{ id: "gone", label: "Gone", type: "text", available: false },
	],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

const reviewFields: ReviewField[] = [
	{ id: "review-topic", datasetId: "notes", label: "Topic", type: "lookup", lookupId: "topics" },
	{ id: "review-tags", datasetId: "notes", label: "Tags", type: "multiple", lookupId: "topics" },
	{ id: "review-cost", datasetId: "notes", label: "Cost", type: "number", numberPrefix: "RM" },
	{ id: "review-ok", datasetId: "notes", label: "OK", type: "boolean" },
	{ id: "review-text", datasetId: "notes", label: "Remark", type: "text" },
];

const review: ReviewReader = {
	lookups: [ { id: "topics", name: "Topics", values: [ "Food", "Fuel" ] } ],
	getReviewStatus: ( _dataset, recordId ) => ( recordId === "b" ? "reviewed" : undefined ),
	resolve: ( field, recordId ) => {
		if ( field.id === "review-topic" && recordId === "a" ) {
			return { value: "Food", status: "manual" };
		}
		return { value: null, status: "none" };
	},
};

const records = [
	{
		id: "a",
		title: "One",
		seen: "2026-03-05T23:30:00Z",
		epoch: "1772755200000",
		size: 3,
		done: true,
		raw: { x: 1 },
	},
	{ id: "b", title: "Two", seen: "2026-03-06", epoch: "1772841600000", size: 5, done: false, raw: [ 1 ] },
];

test( "live money fields and effective lookup exclusions share one chart mapping", () => {
	const live                                     = { ...notificationSchema, id: "notes" };
	const chart                                    = chartDatasetFor( live, reviewFields, review );
	assert.deepEqual( chart.money, live.money );
	const rows                                     = chartRecordsFor(
		live,
		chart,
		[
			{ receiptId: "a", processedAmount: 80, direction: "debit", currency: "MYR" },
			{ receiptId: "b", processedAmount: 45, direction: "credit", currency: "MYR" },
		],
		reviewFields,
		review
	);
	const filtered                                 = filterChartRecords( rows, [
		{ fieldId: "review-topic", operator: "notIn", values: [ "Food", "Fuel" ] },
	] );
	assert.deepEqual(
		filtered.map( ( row ) => row.id ),
		[ "b" ]
	);
	const { processedAmount, direction, currency } = filtered[ 0 ].values;
	assert.deepEqual( [ processedAmount, direction, currency ], [ 45, "credit", "MYR" ] );
} );

function mapped() {
	const chartDataset = chartDatasetFor( dataset, reviewFields, review );
	return {
		chartDataset,
		chartRecords: chartRecordsFor( dataset, chartDataset, records, reviewFields, review ),
	};
}

test( "axes hold source date, number and text fields and single review fields only", () => {
	const { chartDataset } = mapped();
	assert.deepEqual(
		chartDataset.fields.map( ( field ) => [ field.id, field.type ] ),
		[
			[ "id", "text" ],
			[ "title", "text" ],
			[ "seen", "date" ],
			[ "epoch", "date" ],
			[ "size", "number" ],
			[ "review-topic", "text" ],
			[ "review-cost", "number" ],
			[ "review-text", "text" ],
		]
	);
	assert.equal( chartDataset.fields.find( ( field ) => field.id === "review-cost" )?.prefix, "RM" );
	for ( const excluded of [ "done", "raw", "body", "gone", "review-tags", "review-ok" ] ) {
		assert.ok( !chartDataset.fields.some( ( field ) => field.id === excluded ), excluded );
	}
} );

test( "filter fields offer what table pre-filters offer, Review status and booleans included", () => {
	const { filterFields } = mapped().chartDataset;
	const byId             = new Map( filterFields.map( ( field ) => [ field.id, field ] ) );
	assert.equal( byId.get( "done" )?.type, "boolean" );
	assert.equal( byId.get( "review-ok" )?.type, "boolean" );
	assert.deepEqual( byId.get( "review-topic" )?.options, [ "Food", "Fuel" ] );
	assert.equal( byId.get( "reviewStatus" )?.type, "lookup" );
	assert.ok( !byId.has( "body" ) && !byId.has( "gone" ) );
} );

test( "timestamps and epoch strings become Kuala Lumpur days and review values follow the tables", () => {
	const { chartRecords } = mapped();
	assert.deepEqual(
		chartRecords.map( ( item ) => item.id ),
		[ "a", "b" ]
	);
	assert.equal( chartRecords[ 0 ].values.seen, "2026-03-06" );
	assert.equal( chartRecords[ 1 ].values.seen, "2026-03-06" );
	assert.equal( chartRecords[ 0 ].values.epoch, "2026-03-06" );
	assert.equal( chartRecords[ 0 ].values[ "review-topic" ], "Food" );
	assert.equal( chartRecords[ 1 ].values[ "review-topic" ], null );
	assert.equal( chartRecords[ 0 ].values.done, true );
} );

test( "a chart groups by a review lookup and filters on Review status", () => {
	const { chartDataset, chartRecords } = mapped();
	assert.deepEqual( chartRecords[ 1 ].values.reviewStatus, [ "Reviewed", "Unassigned" ] );
	const filtered                       = filterChartRecords( chartRecords, [
		{ fieldId: "reviewStatus", operator: "in", values: [ "Reviewed" ] },
	] );
	assert.deepEqual(
		filtered.map( ( item ) => item.id ),
		[ "b" ]
	);
	const result                         = calculateChart(
		chartRecords,
		{
			datasetId: "notes",
			mode: "summary",
			group: { fieldId: "review-topic" },
			measure: { calc: "count" },
			groupAxis: "x",
			filters: [],
		},
		chartDataset
	);
	assert.ok( result.status === "ok" && result.mode === "summary" );
	assert.deepEqual(
		result.groups.map( ( group ) => [ group.label, group.count ] ),
		[
			[ "Food", 1 ],
			[ "(Missing)", 1 ],
		]
	);
} );

test( "a chart leaves out records whose review lookup is empty, or keeps only those", () => {
	const { chartDataset, chartRecords } = mapped();
	const groups                         = ( operator: "empty" | "notEmpty" ) => {
		const result = calculateChart(
			chartRecords,
			{
				datasetId: "notes",
				mode: "summary",
				group: { fieldId: "review-topic" },
				measure: { calc: "count" },
				groupAxis: "x",
				filters: [ { fieldId: "review-topic", operator } ],
			},
			chartDataset
		);
		assert.ok( result.status === "ok" && result.mode === "summary" );
		return result.groups.map( ( group ) => [ group.label, group.recordIds ] );
	};
	assert.deepEqual( groups( "notEmpty" ), [ [ "Food", [ "a" ] ] ] );
	assert.deepEqual( groups( "empty" ), [ [ "(Missing)", [ "b" ] ] ] );
} );
