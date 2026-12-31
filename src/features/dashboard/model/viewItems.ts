import type { ChartSettings } from "@/lib/charts/chartTypes";
import type { SummaryCard } from "@/lib/cards/summaryCards";
import { checkSummaryCardShape } from "@/lib/cards/summaryCards";
import {
	MAX_VIEW_ITEMS,
	type DashboardChartItem,
	type DashboardCardsItem,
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

export function cardsItems( view: DashboardViewConfig ): DashboardCardsItem[] {
	return view.items.filter( ( item ): item is DashboardCardsItem => item.kind === "cards" );
}

export function canAddCardsRow( view: DashboardViewConfig ) {
	return cardsItems( view ).length === 0 && canAddItem( view );
}

export function canAddSummaryCard( row: DashboardCardsItem ) {
	return row.cards.length < 5;
}

function validCardsRow( row: DashboardCardsItem ) {
	return (
		row.cards.length > 0 &&
		row.cards.length <= 5 &&
		new Set( row.cards.map( ( card ) => card.id ) ).size === row.cards.length &&
		row.cards.every( ( card ) => checkSummaryCardShape( card ).ok )
	);
}

export function withAddedCardsRow( view: DashboardViewConfig, row: DashboardCardsItem ): DashboardViewConfig {
	return withAddedItem( view, row );
}

export function withUpdatedSummaryCard(
	view: DashboardViewConfig,
	rowId: string,
	card: SummaryCard
): DashboardViewConfig {
	const row = cardsItems( view ).find( ( item ) => item.id === rowId );
	if ( !row || !row.cards.some( ( current ) => current.id === card.id ) || !checkSummaryCardShape( card ).ok ) {
		return view;
	}
	return {
		...view,
		items: view.items.map( ( item ) =>
			item.kind === "cards" && item.id === rowId
				? { ...item, cards: item.cards.map( ( current ) => ( current.id === card.id ? card : current ) ) }
				: item
		),
	};
}

export function withAddedSummaryCard(
	view: DashboardViewConfig,
	rowId: string,
	card: SummaryCard
): DashboardViewConfig {
	const row = cardsItems( view ).find( ( item ) => item.id === rowId );
	if (
		!row ||
		!canAddSummaryCard( row ) ||
		!checkSummaryCardShape( card ).ok ||
		view.items.some(
			( item ) => item.kind === "cards" && item.cards.some( ( current ) => current.id === card.id )
		)
	) {
		return view;
	}
	return {
		...view,
		items: view.items.map( ( item ) =>
			item.kind === "cards" && item.id === rowId ? { ...item, cards: [ ...item.cards, card ] } : item
		),
	};
}

export function withoutSummaryCard(
	view: DashboardViewConfig,
	rowId: string,
	cardId: string
): DashboardViewConfig {
	const row = cardsItems( view ).find( ( item ) => item.id === rowId );
	if ( !row || !row.cards.some( ( card ) => card.id === cardId ) ) {
		return view;
	}
	if ( row.cards.length === 1 ) {
		return withoutItem( view, rowId );
	}
	return {
		...view,
		items: view.items.map( ( item ) =>
			item.kind === "cards" && item.id === rowId
				? { ...item, cards: item.cards.filter( ( card ) => card.id !== cardId ) }
				: item
		),
	};
}

export function withReorderedSummaryCard(
	view: DashboardViewConfig,
	rowId: string,
	sourceId: string,
	targetId: string
): DashboardViewConfig {
	const row  = cardsItems( view ).find( ( item ) => item.id === rowId );
	if ( !row ) {
		return view;
	}
	const from = row.cards.findIndex( ( card ) => card.id === sourceId );
	const to   = row.cards.findIndex( ( card ) => card.id === targetId );
	if ( from < 0 || to < 0 || from === to ) {
		return view;
	}
	return {
		...view,
		items: view.items.map( ( item ) => {
			if ( item.kind !== "cards" || item.id !== rowId ) {
				return item;
			}
			return { ...item, cards: moved( item.cards, from, to ) };
		} ),
	};
}

export function withMovedSummaryCard(
	view: DashboardViewConfig,
	rowId: string,
	cardId: string,
	direction: -1 | 1
): DashboardViewConfig {
	const row    = cardsItems( view ).find( ( item ) => item.id === rowId );
	if ( !row ) {
		return view;
	}
	const index  = row.cards.findIndex( ( card ) => card.id === cardId );
	const target = row.cards[ index + direction ];
	return index < 0 || !target ? view : withReorderedSummaryCard( view, rowId, cardId, target.id );
}

export function canAddItem( view: DashboardViewConfig ) {
	return view.items.length < MAX_VIEW_ITEMS;
}

// The last remaining item has no remove action: a view is never empty.
export function canRemoveItem( view: DashboardViewConfig ) {
	return view.items.length > 1;
}

export function withAddedItem( view: DashboardViewConfig, item: DashboardViewItem ): DashboardViewConfig {
	if ( !canAddItem( view ) || view.items.some( ( current ) => current.id === item.id ) ) {
		return view;
	}
	if ( item.kind === "cards" && ( !canAddCardsRow( view ) || !validCardsRow( item ) ) ) {
		return view;
	}
	return { ...view, items: [ ...view.items, item ] };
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
	makeId: ( kind: DashboardViewItem["kind"] | "card" ) => string
): DashboardViewItem[] {
	return items.map( ( item ) =>
		item.kind === "cards"
			? {
					...item,
					id: makeId( item.kind ),
					cards: item.cards.map( ( card ) => ( { ...card, id: makeId( "card" ) } ) ),
				}
			: { ...item, id: makeId( item.kind ) }
	);
}
