import type { DashboardConfig, DashboardViewItem } from "./contracts";
import type { PreFilterCondition } from "./preFilters";

/**
 * The newest saved-view format this build reads. Raise it with every change an older build refuses to
 * open, and teach `viewFormatOf` to recognise that change, so an older browser cannot save over it.
 * 1: builds up to 2026-12-24. 2: empty checks in pre-filters and chart filters. 3: text Equals there. 4: relative dates. 5: lookup exclusions.
 */
export const VIEW_FORMAT        = 5;
export const VIEW_FORMAT_HEADER = "X-View-Format";

// The format that added each operator. The ones not listed are in format 1.
const OPERATOR_FORMATS: Partial<Record<PreFilterCondition["operator"], number>> = {
	empty: 2,
	notEmpty: 2,
	equals: 3,
	notIn: 5,
	pastDays: 4,
	thisMonth: 4,
	lastMonth: 4,
};

function _conditions( item: DashboardViewItem ) {
	return item.kind === "chart"
		? item.config.filters
		: ( item.preFilters ?? [] ).flatMap( ( filter ) => filter.conditions );
}

/** The oldest format that can open `config`. */
export function viewFormatOf( config: DashboardConfig ) {
	const conditions = config.views.flatMap( ( view ) => view.items.flatMap( _conditions ) );
	return Math.max( 1, ...conditions.map( ( condition ) => OPERATOR_FORMATS[ condition.operator ] ?? 1 ) );
}
