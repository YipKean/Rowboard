import type { DashboardViewItem } from "@/lib/dashboard/contracts";

export type ViewItemCounts = { tableCount: number; chartCount: number; cardCount: number; itemCount: number };
type ViewItemCountsSource  = Partial<ViewItemCounts>;

function isCountsSource(
	value: readonly DashboardViewItem[] | ViewItemCountsSource
): value is ViewItemCountsSource {
	return !Array.isArray( value );
}

export function countViewItems( items: readonly DashboardViewItem[] | ViewItemCountsSource ): ViewItemCounts {
	if ( isCountsSource( items ) ) {
		const tableCount = items.tableCount ?? 0;
		const chartCount = items.chartCount ?? 0;
		const cardCount  = items.cardCount ?? 0;
		return {
			tableCount,
			chartCount,
			cardCount,
			itemCount: items.itemCount ?? tableCount + chartCount + cardCount,
		};
	}
	let tableCount = 0;
	let chartCount = 0;
	let cardCount  = 0;
	for ( const item of items ) {
		if ( item.kind === "table" ) {
			tableCount += 1;
		} else if ( item.kind === "chart" ) {
			chartCount += 1;
		} else {
			cardCount += item.cards.length;
		}
	}
	return { tableCount, chartCount, cardCount, itemCount: items.length };
}
