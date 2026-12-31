import assert from "node:assert/strict";
import { test } from "node:test";
import {
	additionalSummaryCard,
	dateConditionsOnly,
	defaultSummaryCard,
	resolveSummaryCardName,
} from "@/lib/cards/cardDraft";
import type { DatasetDefinition } from "@/lib/datasets/contracts";

const moneyDataset: DatasetDefinition = {
	id: "notifications",
	label: "Notifications",
	recordId: "receiptId",
	fields: [
		{ id: "receiptId", label: "Receipt", type: "text" },
		{ id: "receivedAt", label: "Received", type: "date" },
		{ id: "processedAmount", label: "Amount", type: "number" },
		{ id: "amount", label: "Display amount", type: "text" },
		{ id: "direction", label: "Direction", type: "text" },
		{ id: "currency", label: "Currency", type: "text" },
		{ id: "extra", label: "Extra", type: "number", detailOnly: true },
	],
	capabilities: {
		newestFirstBy: "receivedAt",
		filters: {},
		sorting: [],
		details: true,
		pagination: true,
		refresh: true,
	},
	money: {
		amountFieldIds: [ "processedAmount", "amount" ],
		direction: { fieldId: "direction", out: "debit", in: "credit" },
		currencyFieldId: "currency",
	},
};

const genericDataset: DatasetDefinition = {
	...moneyDataset,
	id: "generic",
	label: "Inventory",
	fields: [
		{ id: "name", label: "Name", type: "text" },
		{ id: "units", label: "Units", type: "number" },
		{ id: "hidden", label: "Hidden", type: "number", detailOnly: true },
		{ id: "created", label: "Created", type: "date" },
	],
	capabilities: { ...moneyDataset.capabilities, newestFirstBy: undefined },
	money: undefined,
};

test( "a payment card defaults to declared money out and the newest first date", () => {
	const card = defaultSummaryCard( "card-1", moneyDataset );
	assert.deepEqual( card, {
		id: "card-1",
		name: "",
		datasetId: "notifications",
		measure: { calc: "sum", fieldId: "processedAmount" },
		money: "out",
		filters: [ { fieldId: "receivedAt", operator: "pastDays", value: 30 } ],
	} );
	assert.equal( resolveSummaryCardName( card, moneyDataset ).name, "Total spent" );
} );

test( "generic defaults skip detail fields and use a date condition when available", () => {
	const card  = defaultSummaryCard( "generic-card", genericDataset );
	assert.deepEqual( card.measure, { calc: "sum", fieldId: "units" } );
	assert.deepEqual( card.filters, [ { fieldId: "created", operator: "pastDays", value: 30 } ] );
	assert.equal( resolveSummaryCardName( card, genericDataset ).name, "Total Units" );
	const count = defaultSummaryCard( "count", {
		...genericDataset,
		fields: genericDataset.fields.filter( ( field ) => field.type !== "number" ),
	} );
	assert.deepEqual( count.measure, { calc: "count" } );
} );

test( "new cards keep date conditions only and reset measure defaults for their dataset", () => {
	const previous = {
		...defaultSummaryCard( "old", moneyDataset ),
		measure: { calc: "sum" as const, fieldId: "extra" },
		money: undefined,
		filters: [
			{ fieldId: "receivedAt", operator: "pastDays" as const, value: 7 },
			{ fieldId: "amount", operator: ">" as const, value: 100 },
			{ fieldId: "receivedAt", operator: "before" as const, value: "2026-12-01" },
		],
	};
	assert.deepEqual( dateConditionsOnly( previous.filters ), [ previous.filters[ 0 ], previous.filters[ 2 ] ] );
	const next     = additionalSummaryCard( "new", previous, moneyDataset );
	assert.deepEqual( next.measure, { calc: "sum", fieldId: "processedAmount" } );
	assert.equal( next.money, "out" );
	assert.deepEqual( next.filters, [ previous.filters[ 0 ], previous.filters[ 2 ] ] );
} );
