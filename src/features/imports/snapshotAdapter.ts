import type { DatasetAdapter } from "@/lib/datasets/contracts";
import { snapshotSession, snapshotSorting } from "@/lib/datasets/snapshotSession";
import type { ImportSnapshot } from "./model";

export function adapterForSnapshot( snapshot: ImportSnapshot, zone?: string ): DatasetAdapter {
	const { dataset: storedDataset, records } = snapshot;
	const dataset                             = {
		...storedDataset,
		capabilities: { ...storedDataset.capabilities, sorting: snapshotSorting( storedDataset ) },
	};
	return {
		sourceId: "local-imports",
		sourceLabel: "Local imports",
		dataset,
		authentication: "none",
		createSession: () => snapshotSession( dataset, records, zone ),
	};
}
