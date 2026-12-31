import { demoProvider } from "@/features/demo/demoProvider";
import { createNotificationProvider } from "@/features/notifications/notificationAdapter";
import { createSourceCatalogue } from "@/features/sources/catalogue";
import { DEMO_SOURCE_ID, FIRST_SOURCE_ID, liveDatasetId, type LiveSource } from "@/lib/datasets/liveSources";
import type { FormatDesk } from "@/lib/messageFormats/recentMessages";

/**
 * Every source this dashboard can read. `liveSources` are the ones the server lists beside the first.
 * Notifications are read with the formats on `desk`.
 */
export function dashboardAdapters(
	liveSources: readonly LiveSource[],
	desk?: FormatDesk,
	receivedOrder: readonly string[] = []
) {
	const adapters = createSourceCatalogue(
		{ notificationReceiver: createNotificationProvider( desk ), demo: demoProvider },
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
		]
	);
	return adapters.map( ( adapter ) => {
		if ( !adapter.discoversFields || !receivedOrder.includes( adapter.sourceId ) ) {
			return adapter;
		}
		const dataset = adapter.dataset;
		return {
			...adapter,
			dataset: {
				...dataset,
				capabilities: { ...dataset.capabilities, newestFirstBy: "receivedAt" },
			},
		};
	} );
}
