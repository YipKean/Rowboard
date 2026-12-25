import { checkChartConfig } from "@/lib/charts/chartConfig";
import type { ChartSettings } from "@/lib/charts/chartTypes";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MIN_PAGE_SIZE } from "@/lib/dashboard/contracts";
import { prototypeChartDataset } from "./chartSchemas";

export type ViewKey                   = "daily" | "monthly";
export type PrototypeTable            = {
	id: string;
	title: string;
	span: "half" | "full";
	showDate?: boolean;
	showAmount?: boolean;
	amountPrefix?: string;
	mobileLayout?: "detail" | "summary";
	mobilePinnedFields?: string[];
	pageSize?: number;
};
export type TableItem                 = PrototypeTable & { kind: "table" };
export type ChartItem                 = ChartSettings & { id: string; kind: "chart" };
export type ViewItem                  = TableItem | ChartItem;
export type ViewLayout                = { items: ViewItem[] };
export type ViewLayouts               = Record<ViewKey, ViewLayout>;
export const MAX_ITEMS_PER_VIEW       = 8;
export const MAX_MOBILE_PINS          = 3;
export const MAX_NUMBER_PREFIX_LENGTH = 12;
// The production table setting and the prototype share one set of limits.
export { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MIN_PAGE_SIZE };

export function defaultViewLayouts(): ViewLayouts {
	return {
		daily: { items: [ { kind: "table", id: "daily", title: "Transactions to review", span: "full" } ] },
		monthly: { items: [ { kind: "table", id: "monthly", title: "October transactions", span: "full" } ] },
	};
}

export function isTableItem( item: ViewItem ): item is TableItem {
	return item.kind === "table";
}

export function isChartItem( item: ViewItem ): item is ChartItem {
	return item.kind === "chart";
}

export function tableItems( layout: ViewLayout ): TableItem[] {
	return layout.items.filter( isTableItem );
}

function isObject( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray( value );
}

type ItemHeader = Record<string, unknown> & { id: string; title: string; span: "half" | "full" };

// Ids share one namespace across every item in every view.
function hasValidHeader( item: unknown, ids: Set<string> ): item is ItemHeader {
	return (
		isObject( item ) &&
		typeof item.id === "string" &&
		/^[a-z0-9-]{1,80}$/.test( item.id ) &&
		!ids.has( item.id ) &&
		typeof item.title === "string" &&
		item.title.trim().length > 0 &&
		item.title.length <= 80 &&
		( item.span === "half" || item.span === "full" )
	);
}

function restoreChart( item: unknown, ids: Set<string>, categories: readonly string[] ): ChartItem {
	if ( !hasValidHeader( item, ids ) ) {
		throw new Error( "Invalid saved chart." );
	}
	// Category options come from the saved state, so each restore resolves the
	// dataset schemas against them.
	const checked = checkChartConfig( item.config, ( datasetId ) =>
		prototypeChartDataset( datasetId, categories )
	);
	if ( !checked.ok ) {
		throw new Error( `Invalid saved chart configuration: ${ checked.error }.` );
	}
	ids.add( item.id );
	return { kind: "chart", id: item.id, title: item.title.trim(), span: item.span, config: checked.config };
}

function restoreTable(
	table: unknown,
	ids: Set<string>,
	forceFull: boolean,
	pinnableFieldIds: readonly string[]
): TableItem {
	if (
		!hasValidHeader( table, ids ) ||
		( table.showDate !== undefined && typeof table.showDate !== "boolean" ) ||
		( table.showAmount !== undefined && typeof table.showAmount !== "boolean" ) ||
		( table.amountPrefix !== undefined &&
			( typeof table.amountPrefix !== "string" ||
				table.amountPrefix.length > MAX_NUMBER_PREFIX_LENGTH ) ) ||
		( table.mobileLayout !== undefined &&
			table.mobileLayout !== "detail" &&
			table.mobileLayout !== "summary" ) ||
		( table.pageSize !== undefined &&
			( typeof table.pageSize !== "number" ||
				!Number.isInteger( table.pageSize ) ||
				table.pageSize < MIN_PAGE_SIZE ||
				table.pageSize > MAX_PAGE_SIZE ) )
	) {
		throw new Error( "Invalid saved table." );
	}
	const legacyPin = table.mobilePinnedField;
	const pins      =
		table.mobilePinnedFields === undefined && legacyPin !== undefined
			? legacyPin === null
				? []
				: [ legacyPin ]
			: table.mobilePinnedFields;
	if (
		pins !== undefined &&
		( !Array.isArray( pins ) ||
			pins.length > MAX_MOBILE_PINS ||
			new Set( pins ).size !== pins.length ||
			!pins.every( ( pin ) => typeof pin === "string" && pinnableFieldIds.includes( pin ) ) )
	) {
		throw new Error( "Invalid saved table pins." );
	}
	ids.add( table.id );
	return {
		kind: "table",
		id: table.id,
		title: table.title.trim(),
		span: forceFull ? "full" : table.span,
		...( table.showDate !== undefined ? { showDate: table.showDate as boolean } : {} ),
		...( table.showAmount !== undefined ? { showAmount: table.showAmount as boolean } : {} ),
		...( table.amountPrefix !== undefined ? { amountPrefix: ( table.amountPrefix as string ).trim() } : {} ),
		...( table.mobileLayout !== undefined
			? { mobileLayout: table.mobileLayout as "detail" | "summary" }
			: {} ),
		...( table.pageSize !== undefined ? { pageSize: table.pageSize } : {} ),
		...( pins !== undefined
			? { mobilePinnedFields: ( pins as string[] ).filter( ( pin ) => pin !== "date" ) }
			: {} ),
	};
}

function restoreItems(
	layout: unknown,
	ids: Set<string>,
	pinnableFieldIds: readonly string[],
	categories: readonly string[]
): ViewItem[] {
	if ( !isObject( layout ) || ( layout.columns !== undefined && layout.columns !== 1 && layout.columns !== 2 ) ) {
		throw new Error( "Invalid saved table layout." );
	}
	// Earlier saves held tables only, under `tables`.
	const legacy = layout.items === undefined;
	const list   = legacy ? layout.tables : layout.items;
	if ( !Array.isArray( list ) || list.length < 1 || list.length > MAX_ITEMS_PER_VIEW ) {
		throw new Error( "Invalid saved table layout." );
	}
	return list.map( ( item ): ViewItem => {
		const kind = legacy || !isObject( item ) ? "table" : item.kind;
		if ( kind === "chart" ) {
			return restoreChart( item, ids, categories );
		}
		if ( kind !== "table" ) {
			throw new Error( "Invalid saved view item." );
		}
		return restoreTable( item, ids, layout.columns === 1, pinnableFieldIds );
	} );
}

export function restoreViewLayouts(
	value: unknown,
	pinnableFieldIds: readonly string[],
	categories: readonly string[]
): ViewLayouts {
	if ( value === undefined ) {
		return defaultViewLayouts();
	}
	if ( !isObject( value ) ) {
		throw new Error( "Invalid saved table layout." );
	}

	const ids = new Set<string>();
	return {
		daily: { items: restoreItems( value.daily, ids, pinnableFieldIds, categories ) },
		monthly: { items: restoreItems( value.monthly, ids, pinnableFieldIds, categories ) },
	};
}
