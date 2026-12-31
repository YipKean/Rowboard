import assert from "node:assert/strict";
import { test } from "node:test";
import { countViewItems } from "@/features/dashboard/model/viewCounts";
import type { DashboardViewItem } from "@/lib/dashboard/contracts";

test( "picker counts nested cards while itemCount counts layout rows", () => {
	const items: DashboardViewItem[] = [
		{
			kind: "cards",
			id: "summary",
			title: "Summary",
			span: "full",
			cards: [
				{ id: "spent", name: "Spent", datasetId: "d", measure: { calc: "count" }, filters: [] },
				{ id: "income", name: "Income", datasetId: "d", measure: { calc: "count" }, filters: [] },
			],
		},
	];

	assert.deepEqual( countViewItems( items ), { tableCount: 0, chartCount: 0, cardCount: 2, itemCount: 1 } );
	assert.deepEqual( countViewItems( { tableCount: 0, chartCount: 0, cardCount: 2, itemCount: 1 } ), {
		tableCount: 0,
		chartCount: 0,
		cardCount: 2,
		itemCount: 1,
	} );
} );
