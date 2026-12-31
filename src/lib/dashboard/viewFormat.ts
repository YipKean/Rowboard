import type { DashboardConfig, DashboardViewItem } from "./contracts";
import type { PreFilterCondition } from "./preFilters";

/**
 * The newest saved-view format this build reads. Raise it with every change an older build refuses to
 * open, and teach `viewFormatOf` to recognise that change, so an older browser cannot save over it.
 * 1: builds up to 2026-12-24. 2: empty checks in pre-filters and chart filters. 3: text Equals there. 4: relative dates.
 * 5: lookup exclusions. 6: summary cards.
 */
export const VIEW_FORMAT        = 6;
export const VIEW_FORMAT_HEADER = "X-View-Format";

// The format that added each operator. The ones not listed are in format 1.
const OPERATOR_FORMATS: Partial<Record<PreFilterCondition["operator"], number>> = {
	notIn: 5,
	empty: 2,
	notEmpty: 2,
	equals: 3,
	pastDays: 4,
	thisMonth: 4,
	lastMonth: 4,
};

function _conditions( item: DashboardViewItem ) {
	if ( item.kind === "cards" ) {
		return item.cards.flatMap( ( card ) => card.filters );
	}
	return item.kind === "chart"
		? item.config.filters
		: ( item.preFilters ?? [] ).flatMap( ( filter ) => filter.conditions );
}

/** The oldest format that can open `config`. */
export function viewFormatOf( config: DashboardConfig ) {
	let level = 1;
	for ( const view of config.views ) {
		for ( const item of view.items ) {
			if ( item.kind === "cards" ) {
				level = Math.max( level, 6 );
			}
			for ( const condition of _conditions( item ) ) {
				level = Math.max( level, OPERATOR_FORMATS[ condition.operator ] ?? 1 );
			}
		}
	}
	return level;
}
