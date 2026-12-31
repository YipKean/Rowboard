import type { ChartDataset, ChartRecordsState } from "../charts/chartTypes";
import { coverageFor } from "../dashboard/coverage";
import { planPeriods, shiftDay } from "../dashboard/periods";
import type { SummaryCard } from "./summaryCards";

type Range = { label: string; start?: string; end?: string };

export function cardCoverage(
	card: SummaryCard,
	dataset: ChartDataset,
	state: Extract<ChartRecordsState, { status: "ready" }>,
	today: string
) {
	const periods      = planPeriods( card.filters, today );
	const ranges       = new Map<string, Range>();
	for ( const rule of card.filters ) {
		const period       = periods.get( rule );
		const start        = rule.operator === "after" ? shiftDay( rule.value, 1 ) : period?.start;
		const end          =
			rule.operator === "before" ? shiftDay( rule.value, -1 ) : period && shiftDay( period.end, -1 );
		if ( !start && !end ) {
			continue;
		}
		const field        = rule.fieldId;
		const range: Range = ranges.get( field ) ?? {
			label: dataset.filterFields.find( ( item ) => item.id === field )?.label ?? field,
		};
		if ( start && ( !range.start || start > range.start ) ) {
			range.start = start;
		}
		if ( end && ( !range.end || end < range.end ) ) {
			range.end = end;
		}
		ranges.set( field, range );
	}
	const order        = dataset.newestFirstBy;
	const extent       = state.extent ?? { cursor: null, stop: "end", sourcePartial: !!state.partial };
	const coverage     = coverageFor(
		{ ...extent, sourcePartial: extent.sourcePartial || !!state.savedAt },
		state.records,
		new Map(),
		{ fields: dataset.filterFields, defaultField: order },
		( record, field ) => record.values[ field ]
	);
	// A monotone run of Posted or review dates is not an ordering guarantee.
	const orderedRange = order && ranges.get( order );
	if ( coverage.oldest && orderedRange && orderedRange.end && coverage.oldest > orderedRange.end ) {
		coverage.notReached = true;
	}
	return { coverage, ranges: [ ...ranges.values() ] };
}
