import type { DashboardViewConfig } from "@/lib/dashboard/contracts";

// Charts are left alone: one whose field was deleted shows as unavailable
// rather than being silently rewritten.
export function reconcileViewFields(
	view: DashboardViewConfig,
	reviewFieldsByDataset: ReadonlyMap<string, Set<string>>
): DashboardViewConfig {
	return {
		...view,
		items: view.items.map( ( table ) => {
			if ( table.kind === "chart" ) {
				return table;
			}
			const reviewIds = reviewFieldsByDataset.get( table.datasetId );
			const hasField  = ( id: string ) => !id.startsWith( "review-" ) || !!reviewIds?.has( id );
			return {
				...table,
				reviewFieldIds: table.reviewFieldIds?.filter( hasField ),
				reviewFieldOrder: table.reviewFieldOrder?.filter( hasField ),
				preFilters: table.preFilters?.filter( ( filter ) =>
					filter.conditions.every( ( condition ) => hasField( condition.fieldId ) )
				),
				mobilePinnedFieldIds: table.mobilePinnedFieldIds?.filter( hasField ),
			};
		} ),
	};
}
