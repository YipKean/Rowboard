import type { DatasetRecord } from "@/lib/datasets/contracts";

export type ViewFixture = { id: string; filter?: { field: "status" | "region"; value: string } };

export const viewFixtures = [
	{ id: "all-field-notes" },
	{ id: "needs-review", filter: { field: "status", value: "Review" } },
	{ id: "north-region", filter: { field: "region", value: "North" } },
	{ id: "ready-notes", filter: { field: "status", value: "Ready" } },
	{ id: "blocked-notes", filter: { field: "status", value: "Blocked" } },
	{ id: "east-region", filter: { field: "region", value: "East" } },
	{ id: "central-region", filter: { field: "region", value: "Central" } },
] as const satisfies readonly ViewFixture[];

export function recordsForView( records: readonly DatasetRecord[], view: ViewFixture ) {
	if ( !view.filter ) {
		return records;
	}
	return records.filter( ( record ) => String( record[ view.filter!.field ] ?? "" ) === view.filter!.value );
}
