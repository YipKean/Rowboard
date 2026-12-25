import type { DashboardConfig, DashboardViewItem } from "./contracts";
import { isEmptyOperator } from "./preFilters";

/**
 * The newest saved-view format this build reads. Raise it with every change an older build refuses to
 * open, and teach `viewFormatOf` to recognise that change, so an older browser cannot save over it.
 * 1: builds up to 2026-12-24. 2: empty checks in pre-filters and chart filters.
 */
export const VIEW_FORMAT        = 2;
export const VIEW_FORMAT_HEADER = "X-View-Format";

function _conditions( item: DashboardViewItem ) {
	return item.kind === "chart"
		? item.config.filters
		: ( item.preFilters ?? [] ).flatMap( ( filter ) => filter.conditions );
}

/** The oldest format that can open `config`. */
export function viewFormatOf( config: DashboardConfig ) {
	const conditions = config.views.flatMap( ( view ) => view.items.flatMap( _conditions ) );
	return conditions.some( ( condition ) => isEmptyOperator( condition.operator ) ) ? 2 : 1;
}
