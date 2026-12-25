import type { ChartSettings } from "@/lib/charts/chartTypes";
import {
	MAX_VIEW_ITEMS,
	type DashboardChartItem,
	type DashboardTableConfig,
	type DashboardTableItem,
	type DashboardViewConfig,
	type DashboardViewItem,
} from "@/lib/dashboard/contracts";

// Pure edits to a view's ordered item list. Every one returns the same view
// when the edit is not allowed, so callers can pass them to a state updater.

function moved<T>( list: readonly T[], from: number, to: number ): T[] {
	const next = [ ...list ];
	next.splice( to, 0, ...next.splice( from, 1 ) );
	return next;
}

export function tableItems( view: DashboardViewConfig ): DashboardTableItem[] {
	return view.items.filter( ( item ): item is DashboardTableItem => item.kind === "table" );
}

export function chartItems( view: DashboardViewConfig ): DashboardChartItem[] {
	return view.items.filter( ( item ): item is DashboardChartItem => item.kind === "chart" );
}

export function canAddItem( view: DashboardViewConfig ) {
	return view.items.length < MAX_VIEW_ITEMS;
}

// The last remaining item has no remove action: a view is never empty.
export function canRemoveItem( view: DashboardViewConfig ) {
	return view.items.length > 1;
}

export function withAddedItem( view: DashboardViewConfig, item: DashboardViewItem ): DashboardViewConfig {
	return canAddItem( view ) ? { ...view, items: [ ...view.items, item ] } : view;
}

export function withUpdatedTable(
	view: DashboardViewConfig,
	id: string,
	update: ( table: DashboardTableConfig ) => DashboardTableConfig
): DashboardViewConfig {
	return {
		...view,
		items: view.items.map( ( item ) =>
			item.kind === "table" && item.id === id ? { ...update( item ), kind: "table" } : item
		),
	};
}

export function withUpdatedChart(
	view: DashboardViewConfig,
	id: string,
	settings: ChartSettings
): DashboardViewConfig {
	return {
		...view,
		items: view.items.map( ( item ) =>
			item.kind === "chart" && item.id === id ? { ...item, ...settings } : item
		),
	};
}

export function withoutItem( view: DashboardViewConfig, id: string ): DashboardViewConfig {
	if ( !canRemoveItem( view ) ) {
		return view;
	}
	return { ...view, items: view.items.filter( ( item ) => item.id !== id ) };
}

export function withReorderedItem(
	view: DashboardViewConfig,
	sourceId: string,
	targetId: string
): DashboardViewConfig {
	const from = view.items.findIndex( ( item ) => item.id === sourceId );
	const to   = view.items.findIndex( ( item ) => item.id === targetId );
	if ( from < 0 || to < 0 || from === to ) {
		return view;
	}
	return { ...view, items: moved( view.items, from, to ) };
}

export function withMovedItem( view: DashboardViewConfig, id: string, direction: -1 | 1 ): DashboardViewConfig {
	const index  = view.items.findIndex( ( item ) => item.id === id );
	const target = view.items[ index + direction ];
	return index < 0 || !target ? view : withReorderedItem( view, id, target.id );
}

// The copy sits right after its original.
export function withDuplicatedTable(
	view: DashboardViewConfig,
	id: string,
	copyId: string,
	copyTitle: string
): DashboardViewConfig {
	const index    = view.items.findIndex( ( item ) => item.kind === "table" && item.id === id );
	if ( index < 0 || !canAddItem( view ) ) {
		return view;
	}
	const original = view.items[ index ];
	const copy     = { ...original, id: copyId, title: copyTitle };
	return { ...view, items: [ ...view.items.slice( 0, index + 1 ), copy, ...view.items.slice( index + 1 ) ] };
}

// A duplicated view gets new ids for every item, charts included.
export function withNewItemIds(
	items: readonly DashboardViewItem[],
	makeId: ( kind: DashboardViewItem["kind"] ) => string
): DashboardViewItem[] {
	return items.map( ( item ) => ( { ...item, id: makeId( item.kind ) } ) );
}
