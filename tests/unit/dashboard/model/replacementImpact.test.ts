import assert from "node:assert/strict";
import { test } from "node:test";
import { tableItem, type DashboardViewConfig } from "@/lib/dashboard/contracts";
import { replacementImpactsFor } from "@/features/dashboard/model/replacementImpact";

function view( state: "saved" | "draft", items: DashboardViewConfig["items"] ) {
	return { view: { id: state, name: "Inventory", items }, state };
}

function labels( key: string, field?: string ) {
	return field ? `${ key } ${ field }` : key;
}

test( "saved and draft charts report grouping, measure, axes, and filter references by chart title", () => {
	const impacts = replacementImpactsFor(
		[
			view( "saved", [
				{
					kind: "chart",
					id: "summary",
					title: "By category",
					span: "half",
					config: {
						datasetId: "inventory",
						mode: "summary",
						group: { fieldId: "category" },
						measure: { calc: "sum", fieldId: "amount" },
						groupAxis: "x",
						filters: [ { fieldId: "active", operator: "is", value: true } ],
					},
				},
			] ),
			view( "draft", [
				{
					kind: "chart",
					id: "individual",
					title: "Trend",
					span: "full",
					config: {
						datasetId: "inventory",
						mode: "individual",
						xFieldId: "date",
						yFieldId: "amount",
						filters: [ { fieldId: "status", operator: "contains", value: "active" } ],
					},
				},
			] ),
		],
		[],
		"inventory",
		labels
	);

	assert.deepEqual( impacts.items, [ "Inventory (savedView) · By category", "Inventory (draftView) · Trend" ] );
	assert.deepEqual( impacts.references.category, [ "Inventory (savedView) · By category: impactChartGroup" ] );
	assert.deepEqual( impacts.references.amount, [
		"Inventory (savedView) · By category: impactChartMeasure",
		"Inventory (draftView) · Trend: impactChartAxis",
	] );
	assert.deepEqual( impacts.references.active, [ "Inventory (savedView) · By category: impactChartFilter" ] );
	assert.deepEqual( impacts.references.date, [ "Inventory (draftView) · Trend: impactChartAxis" ] );
	assert.deepEqual( impacts.references.status, [ "Inventory (draftView) · Trend: impactChartFilter" ] );
} );

test( "chart field references for another dataset are ignored", () => {
	const impacts = replacementImpactsFor(
		[
			view( "saved", [
				{
					kind: "chart",
					id: "other",
					title: "Other",
					span: "half",
					config: {
						datasetId: "other-dataset",
						mode: "individual",
						xFieldId: "x",
						yFieldId: "y",
						filters: [],
					},
				},
			] ),
		],
		[],
		"inventory",
		labels
	);
	assert.deepEqual( impacts, { references: {}, items: [] } );
} );

test( "cards report per-card measures and filters, including Count-only cards", () => {
	const row     = {
		kind: "cards" as const,
		id: "money-row",
		title: "Monthly summary",
		span: "full" as const,
		cards: [
			{
				id: "spent",
				name: "Spent",
				datasetId: "inventory",
				measure: { calc: "sum" as const, fieldId: "amount" },
				money: "out" as const,
				filters: [ { fieldId: "category", operator: "notIn" as const, values: [ "Transfer" ] } ],
			},
			{
				id: "receipt-count",
				name: "Receipts",
				datasetId: "inventory",
				measure: { calc: "count" as const },
				filters: [],
			},
			{
				id: "other-count",
				name: "Other source",
				datasetId: "other-dataset",
				measure: { calc: "count" as const },
				filters: [ { fieldId: "unrelated", operator: "is" as const, value: true } ],
			},
		],
	};
	const impacts = replacementImpactsFor( [ view( "saved", [ row ] ) ], [], "inventory", labels );

	assert.deepEqual( impacts.items, [
		"Inventory (savedView) \u00b7 Monthly summary / Spent",
		"Inventory (savedView) \u00b7 Monthly summary / Receipts",
	] );
	assert.deepEqual( impacts.references.amount, [
		"Inventory (savedView) \u00b7 Monthly summary / Spent: impactCardMeasure",
	] );
	assert.deepEqual( impacts.references.category, [
		"Inventory (savedView) \u00b7 Monthly summary / Spent: impactCardFilter",
	] );
	assert.equal( impacts.references.unrelated, undefined );
} );

test( "table field, filter, sort, pre-filter, and pin references keep their impact labels", () => {
	const table   = tableItem( {
		id: "items",
		title: "Items",
		datasetId: "inventory",
		span: "half",
		visibleRows: 10,
		refreshSeconds: 30,
		fields: [ { fieldId: "name", label: "Name", width: 180 } ],
		filters: [ { fieldId: "status", operator: "equals", value: "active" } ],
		sort: { fieldId: "amount", direction: "ascending" },
		preFilters: [
			{
				id: "open",
				label: "Open",
				enabled: true,
				conditions: [ { fieldId: "ready", operator: "is", value: true } ],
			},
		],
		mobilePinnedFieldIds: [ "sku" ],
	} );
	const impacts = replacementImpactsFor( [ view( "saved", [ table ] ) ], [], "inventory", labels );

	assert.deepEqual( impacts.items, [ "Inventory (savedView) · Items" ] );
	assert.deepEqual( impacts.references.name, [ "Inventory (savedView) · Items: impactColumn" ] );
	assert.deepEqual( impacts.references.status, [ "Inventory (savedView) · Items: impactSourceFilter" ] );
	assert.deepEqual( impacts.references.amount, [ "Inventory (savedView) · Items: impactSort" ] );
	assert.deepEqual( impacts.references.ready, [ "Inventory (savedView) · Items: impactPreFilter" ] );
	assert.deepEqual( impacts.references.sku, [ "Inventory (savedView) · Items: impactMobilePin" ] );
} );
