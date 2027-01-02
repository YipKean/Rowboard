import { createSpendingProvider, demoProvider } from "@/features/demo/demoProvider";
import { createNotificationProvider } from "@/features/notifications/notificationAdapter";
import { createSourceCatalogue } from "@/features/sources/catalogue";
import {
	DEMO_SOURCE_ID,
	DEMO_SPENDING_SOURCE_ID,
	FIRST_SOURCE_ID,
	liveDatasetId,
	type LiveSource,
} from "@/lib/datasets/liveSources";
import { DEMO_SPENDING_DATASET_ID } from "@/lib/demo/spendingWorkspace";
import type { FormatDesk } from "@/lib/messageFormats/recentMessages";

/**
 * Every source this dashboard can read. `liveSources` are the ones the server lists beside the first.
 * Notifications are read with the formats on `desk`. Only visitors of a public `demo` get its spending records.
 */
export function dashboardAdapters(
	liveSources: readonly LiveSource[],
	desk?: FormatDesk,
	receivedOrder: readonly string[] = [],
	demo = false
) {
	const adapters = createSourceCatalogue(
		{
			notificationReceiver: createNotificationProvider( desk ),
			demo: demoProvider,
			spending: createSpendingProvider( desk ),
		},
		[
			{
				id: FIRST_SOURCE_ID,
				providerId: "notificationReceiver",
				datasets: [ { key: "receipts", datasetId: "notifications" } ],
			},
			{
				id: DEMO_SOURCE_ID,
				providerId: "demo",
				datasets: [ { key: "field-notes", datasetId: "demo-field-notes" } ],
			},
			// Last, because a new workspace's Overview is built from the first two datasets.
			...liveSources.map( ( { id, label } ) => ( {
				id,
				label,
				providerId: "notificationReceiver",
				datasets: [ { key: "receipts", datasetId: liveDatasetId( id ), label } ],
			} ) ),
			...( demo
				? [
						{
							id: DEMO_SPENDING_SOURCE_ID,
							providerId: "spending" as const,
							datasets: [ { key: "spending", datasetId: DEMO_SPENDING_DATASET_ID } ],
						},
					]
				: [] ),
		]
	);
	return adapters.map( ( adapter ) => {
		if ( !adapter.discoversFields || !receivedOrder.includes( adapter.sourceId ) ) {
			return adapter;
		}
		const dataset = adapter.dataset;
		return {
			...adapter,
			dataset: { ...dataset, capabilities: { ...dataset.capabilities, newestFirstBy: "receivedAt" } },
		};
	} );
}
