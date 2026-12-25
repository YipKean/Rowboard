import type { ChartSettings } from "@/lib/charts/chartTypes";
import { createDefaultState, type PrototypeState } from "./model";
import { defaultPreFilters } from "./preFilters";
import { MAX_ITEMS_PER_VIEW, tableItems, type ChartItem, type TableItem, type ViewKey } from "./tableLayouts";

// Records keyed by table id and the items of every view share one namespace,
// so a new id is checked against all of them, not just the active view.
function takenIds( state: PrototypeState ) {
	const ids = new Set<string>( [
		...Object.keys( state.visibility ),
		...Object.keys( state.preFilters ),
		...Object.keys( state.fieldOrder ),
	] );
	for ( const layout of Object.values( state.viewLayouts ) ) {
		for ( const item of layout.items ) {
			ids.add( item.id );
		}
	}
	return ids;
}

export function nextItemId( state: PrototypeState, kind: "table" | "chart", prefix: string ) {
	const taken  = takenIds( state );
	let sequence = 0;
	while ( taken.has( `${ kind }-${ prefix }-${ sequence }` ) ) {
		sequence += 1;
	}
	return `${ kind }-${ prefix }-${ sequence }`;
}

export function canAddItem( state: PrototypeState, view: ViewKey ) {
	return state.viewLayouts[ view ].items.length < MAX_ITEMS_PER_VIEW;
}

// The last remaining item has no remove action: a view is never empty.
export function canRemoveItem( state: PrototypeState, view: ViewKey ) {
	return state.viewLayouts[ view ].items.length > 1;
}

// A new table copies the view's original table when it still exists and
// starts from the view's defaults when it was removed.
export function withNewTable(
	state: PrototypeState,
	view: ViewKey,
	prefix: string,
	titleFor: ( position: number ) => string
): PrototypeState {
	if ( !canAddItem( state, view ) ) {
		return state;
	}
	const layout           = state.viewLayouts[ view ];
	const original         = tableItems( layout ).find( ( item ) => item.id === view );
	const id               = nextItemId( state, "table", prefix );
	const table: TableItem = {
		...original,
		kind: "table",
		id,
		title: titleFor( tableItems( layout ).length + 1 ),
		span: "half",
	};
	const copiedFieldOrder = original ? state.fieldOrder[ view ] : undefined;
	const visibility       =
		( original ? state.visibility[ view ] : undefined ) ?? createDefaultState().visibility[ view ];
	return {
		...state,
		viewLayouts: { ...state.viewLayouts, [ view ]: { ...layout, items: [ ...layout.items, table ] } },
		visibility: { ...state.visibility, [ id ]: [ ...visibility ] },
		fieldOrder: copiedFieldOrder
			? { ...state.fieldOrder, [ id ]: [ ...copiedFieldOrder ] }
			: state.fieldOrder,
		preFilters: { ...state.preFilters, [ id ]: defaultPreFilters() },
	};
}

export function withNewChart(
	state: PrototypeState,
	view: ViewKey,
	prefix: string,
	settings: ChartSettings
): { state: PrototypeState; id: string | null } {
	if ( !canAddItem( state, view ) ) {
		return { state, id: null };
	}
	const layout           = state.viewLayouts[ view ];
	const id               = nextItemId( state, "chart", prefix );
	const chart: ChartItem = { kind: "chart", id, ...settings };
	return {
		id,
		state: {
			...state,
			viewLayouts: { ...state.viewLayouts, [ view ]: { ...layout, items: [ ...layout.items, chart ] } },
		},
	};
}

export function withUpdatedChart(
	state: PrototypeState,
	view: ViewKey,
	id: string,
	settings: ChartSettings
): PrototypeState {
	const layout = state.viewLayouts[ view ];
	return {
		...state,
		viewLayouts: {
			...state.viewLayouts,
			[ view ]: {
				...layout,
				items: layout.items.map( ( item ) =>
					item.kind === "chart" && item.id === id ? { ...item, ...settings } : item
				),
			},
		},
	};
}

function withoutKey<T>( values: Record<string, T>, key: string ) {
	return Object.fromEntries( Object.entries( values ).filter( ( [ id ] ) => id !== key ) );
}

export function withoutItem( state: PrototypeState, view: ViewKey, id: string ): PrototypeState {
	const layout = state.viewLayouts[ view ];
	const item   = layout.items.find( ( candidate ) => candidate.id === id );
	if ( !item || !canRemoveItem( state, view ) ) {
		return state;
	}
	const next   = {
		...state,
		viewLayouts: {
			...state.viewLayouts,
			[ view ]: { ...layout, items: layout.items.filter( ( candidate ) => candidate.id !== id ) },
		},
	};
	if ( item.kind === "chart" ) {
		return next;
	}
	return {
		...next,
		visibility: withoutKey( state.visibility, id ),
		fieldOrder: withoutKey( state.fieldOrder, id ),
		preFilters: withoutKey( state.preFilters, id ),
	};
}
