import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetRecord } from "@/lib/datasets/contracts";
import { unmatchedAnnotatedRecordCount, unresolvedReplacementReferences } from "@/lib/datasets/replacement";

test( "replacement checks referenced fields for missing, unavailable, or changed types", () => {
	const previousFields = [
		{ id: "kept", label: "Kept", type: "text" as const },
		{ id: "changed", label: "Changed", type: "number" as const },
		{ id: "retired", label: "Retired", type: "boolean" as const },
	];
	const nextFields     = [
		{ id: "kept", label: "Kept", type: "text" as const },
		{ id: "changed", label: "Changed", type: "text" as const },
		{ id: "unavailable", label: "Unavailable", type: "boolean" as const, available: false },
	];
	assert.deepEqual(
		unresolvedReplacementReferences( previousFields, nextFields, {
			kept: [ "table" ],
			changed: [ "chart" ],
			retired: [ "filter" ],
			unknown: [ "stale reference" ],
		} ),
		[ "changed", "retired" ]
	);
} );

test( "unmatched annotated count uses unique ids present in the old snapshot", () => {
	const previous: DatasetRecord[] = [ { id: "a" }, { id: "b" }, { id: "c" } ];
	const next: DatasetRecord[]     = [ { id: "b" }, { id: "c" }, { id: "new" } ];
	assert.equal( unmatchedAnnotatedRecordCount( [ "a", "a", "b", "missing" ], previous, "id", next, "id" ), 1 );
} );
