import type { DashboardViewConfig } from "@/lib/dashboard/contracts";

// Charts are left alone: one whose field was deleted shows as unavailable
// rather than being silently rewritten.
export function reconcileViewFields(
	view: DashboardViewConfig,
	reviewFieldsByDataset: ReadonlyMap<string, Set<string>>
): DashboardViewConfig {
	return {
		...view,
		items: view.items.map( ( item ) => {
			if ( item.kind !== "table" ) {
				return item;
			}
			const reviewIds = reviewFieldsByDataset.get( item.datasetId );
			const hasField  = ( id: string ) => !id.startsWith( "review-" ) || !!reviewIds?.has( id );
			return {
				...item,
				reviewFieldIds: item.reviewFieldIds?.filter( hasField ),
				reviewFieldOrder: item.reviewFieldOrder?.filter( hasField ),
				preFilters: item.preFilters?.filter( ( filter ) =>
					filter.conditions.every( ( condition ) => hasField( condition.fieldId ) )
				),
				mobilePinnedFieldIds: item.mobilePinnedFieldIds?.filter( hasField ),
			};
		} ),
	};
}
