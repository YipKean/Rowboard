import {
	isDatasetFilter,
	isDatasetSort,
	type DatasetDefinition,
	type DatasetField,
	type DatasetFilter,
	type DatasetSort,
} from "../datasets/contracts";
import { checkSummaryCardShape, type SummaryCard } from "../cards/summaryCards";
import { checkChartConfigShape } from "../charts/chartConfig";
import { MAX_CHART_TITLE_LENGTH, type ChartConfig } from "../charts/chartTypes";
import { MAX_PRE_FILTERS, parsePreFilter, type PreFilter } from "./preFilters";

export const DASHBOARD_CONFIG_VERSION = 1 as const;
export const MIN_VISIBLE_ROWS         = 5;
export const MAX_VISIBLE_ROWS         = 25;
export const DEFAULT_VISIBLE_ROWS     = 10;
export const MIN_REFRESH_SECONDS      = 10;
export const MAX_REFRESH_SECONDS      = 3_600;
export const DATASET_FETCH_LIMIT      = 50;
export const MAX_VIEW_ITEMS           = 8;
export const MIN_PAGE_SIZE            = 1;
export const MAX_PAGE_SIZE            = 100;
export const DEFAULT_PAGE_SIZE        = 50;

export type TableFieldConfig = { fieldId: string; label: string; width: number; numberPrefix?: string };

export type TableFilterConfig = DatasetFilter;

export type DashboardTableConfig = {
	id: string;
	title: string;
	datasetId: string;
	span: "half" | "full";
	visibleRows: number;
	pageSize?: number;
	refreshSeconds: number;
	fields: TableFieldConfig[];
	filters: TableFilterConfig[];
	sort?: DatasetSort;
	detailsMode?: "inline" | "popout";
	reviewFieldIds?: string[];
	reviewFieldOrder?: string[];
	mobileLayout?: "detail" | "summary";
	mobilePinnedFieldIds?: string[];
	preFilters?: PreFilter[];
};

// A chart's dataset and fields are checked when it renders, not on load, so a
// chart whose field was deleted still loads and shows as unavailable.
export type DashboardChartConfig = { id: string; title: string; span: "half" | "full"; config: ChartConfig };

export type DashboardTableItem = { kind: "table" } & DashboardTableConfig;
export type DashboardChartItem = { kind: "chart" } & DashboardChartConfig;
export type DashboardCardsItem = {
	kind: "cards";
	id: string;
	title: string;
	span: "full";
	cards: SummaryCard[];
};
export type DashboardViewItem  = DashboardTableItem | DashboardChartItem | DashboardCardsItem;

export type DashboardViewConfig = { id: string; name: string; items: DashboardViewItem[] };

export type DashboardConfig = {
	version: typeof DASHBOARD_CONFIG_VERSION;
	activeViewId: string;
	views: DashboardViewConfig[];
};

function object( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function nonEmptyString( value: unknown ): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function isPositiveWidth( value: unknown ): value is number {
	return typeof value === "number" && Number.isFinite( value ) && value >= 80 && value <= 640;
}

function isTableFieldConfig( value: unknown ): value is TableFieldConfig {
	return (
		object( value ) &&
		nonEmptyString( value.fieldId ) &&
		nonEmptyString( value.label ) &&
		isPositiveWidth( value.width ) &&
		( value.numberPrefix === undefined ||
			( typeof value.numberPrefix === "string" && value.numberPrefix.length <= 20 ) )
	);
}

function isReviewFieldId( id: unknown ): id is string {
	return typeof id === "string" && /^review-[a-z0-9-]{1,93}$/.test( id );
}

function validReviewFieldIds( value: unknown ): boolean {
	return Array.isArray( value ) && value.every( isReviewFieldId ) && new Set( value ).size === value.length;
}

function validMobilePinnedFieldIds( value: unknown ): boolean {
	return (
		Array.isArray( value ) &&
		value.length <= 3 &&
		value.every( nonEmptyString ) &&
		new Set( value ).size === value.length
	);
}

function validPreFilters( value: unknown ): boolean {
	if ( !Array.isArray( value ) || value.length > MAX_PRE_FILTERS ) {
		return false;
	}
	try {
		const parsed = value.map( ( item ) => parsePreFilter( item ) );
		return (
			new Set( parsed.map( ( item ) => item.id ) ).size === parsed.length &&
			new Set( parsed.map( ( item ) => item.label.toLowerCase() ) ).size === parsed.length
		);
	} catch {
		return false;
	}
}

function isTableConfig( value: unknown ): value is DashboardTableConfig {
	return (
		object( value ) &&
		nonEmptyString( value.id ) &&
		nonEmptyString( value.title ) &&
		nonEmptyString( value.datasetId ) &&
		( value.span === "half" || value.span === "full" ) &&
		typeof value.visibleRows === "number" &&
		Number.isInteger( value.visibleRows ) &&
		value.visibleRows >= MIN_VISIBLE_ROWS &&
		value.visibleRows <= MAX_VISIBLE_ROWS &&
		( value.pageSize === undefined ||
			( typeof value.pageSize === "number" &&
				Number.isInteger( value.pageSize ) &&
				value.pageSize >= MIN_PAGE_SIZE &&
				value.pageSize <= MAX_PAGE_SIZE ) ) &&
		typeof value.refreshSeconds === "number" &&
		Number.isInteger( value.refreshSeconds ) &&
		value.refreshSeconds >= MIN_REFRESH_SECONDS &&
		value.refreshSeconds <= MAX_REFRESH_SECONDS &&
		Array.isArray( value.fields ) &&
		value.fields.length > 0 &&
		value.fields.every( isTableFieldConfig ) &&
		new Set( value.fields.map( ( field ) => field.fieldId ) ).size === value.fields.length &&
		Array.isArray( value.filters ) &&
		value.filters.every( isDatasetFilter ) &&
		( value.sort === undefined || isDatasetSort( value.sort ) ) &&
		( value.detailsMode === undefined ||
			value.detailsMode === "inline" ||
			value.detailsMode === "popout" ) &&
		( value.reviewFieldIds === undefined || validReviewFieldIds( value.reviewFieldIds ) ) &&
		( value.reviewFieldOrder === undefined || validReviewFieldIds( value.reviewFieldOrder ) ) &&
		( value.mobileLayout === undefined ||
			value.mobileLayout === "detail" ||
			value.mobileLayout === "summary" ) &&
		( value.mobilePinnedFieldIds === undefined || validMobilePinnedFieldIds( value.mobilePinnedFieldIds ) ) &&
		( value.preFilters === undefined || validPreFilters( value.preFilters ) )
	);
}

function isChartItem( value: unknown ): value is DashboardChartItem {
	return (
		object( value ) &&
		value.kind === "chart" &&
		nonEmptyString( value.id ) &&
		nonEmptyString( value.title ) &&
		value.title.length <= MAX_CHART_TITLE_LENGTH &&
		( value.span === "half" || value.span === "full" ) &&
		checkChartConfigShape( value.config ).ok
	);
}

function _cardsItem( value: unknown ): DashboardCardsItem | null {
	if (
		!object( value ) ||
		value.kind !== "cards" ||
		!nonEmptyString( value.id ) ||
		!nonEmptyString( value.title ) ||
		value.title.length > MAX_CHART_TITLE_LENGTH ||
		value.span !== "full" ||
		!Array.isArray( value.cards ) ||
		!value.cards.length
	) {
		return null;
	}
	const cards: SummaryCard[] = [];
	const ids                  = new Set<string>();
	for ( const raw of value.cards ) {
		const checked = checkSummaryCardShape( raw );
		if ( !checked.ok || ids.has( checked.card.id ) ) {
			return null;
		}
		ids.add( checked.card.id );
		cards.push( checked.card );
	}
	return { kind: "cards", id: value.id, title: value.title, span: "full", cards };
}

function isViewItem( value: unknown ): value is DashboardViewItem {
	return (
		isChartItem( value ) ||
		!!_cardsItem( value ) ||
		( object( value ) && value.kind === "table" && isTableConfig( value ) )
	);
}

function isViewConfig( value: unknown ): value is DashboardViewConfig {
	return (
		object( value ) &&
		nonEmptyString( value.id ) &&
		nonEmptyString( value.name ) &&
		Array.isArray( value.items ) &&
		value.items.length > 0 &&
		// No upper bound on load: views saved before the cap may hold more
		// than MAX_VIEW_ITEMS tables. The cap only stops adding.
		value.items.every( isViewItem ) &&
		new Set( value.items.map( ( item ) => item.id ) ).size === value.items.length
	);
}

// Earlier saves held tables only, under `tables`.
function withItems( view: unknown ): unknown {
	if ( !object( view ) || view.items !== undefined ) {
		return view;
	}
	if ( !Array.isArray( view.tables ) ) {
		return view;
	}
	const { tables, ...rest } = view;
	return { ...rest, items: tables.map( ( table ) => ( object( table ) ? { ...table, kind: "table" } : table ) ) };
}

function withLegacyViews( value: unknown ): unknown {
	return object( value ) && Array.isArray( value.views )
		? { ...value, views: value.views.map( withItems ) }
		: value;
}

export function isDashboardConfig( value: unknown ): value is DashboardConfig {
	return (
		object( value ) &&
		value.version === DASHBOARD_CONFIG_VERSION &&
		nonEmptyString( value.activeViewId ) &&
		Array.isArray( value.views ) &&
		value.views.length > 0 &&
		value.views.every( isViewConfig ) &&
		value.views.some( ( view ) => view.id === value.activeViewId )
	);
}

export function parseDashboardConfig( raw: unknown, datasets?: DatasetDefinition[] ): DashboardConfig | null {
	const value       = withLegacyViews( raw );
	if ( !isDashboardConfig( value ) ) {
		return null;
	}
	const viewIds     = new Set( value.views.map( ( view ) => view.id ) );
	if ( viewIds.size !== value.views.length ) {
		return null;
	}
	if ( !datasets ) {
		return value;
	}
	const definitions = new Map( datasets.map( ( dataset ) => [ dataset.id, dataset ] ) );
	for ( const view of value.views ) {
		for ( const table of view.items ) {
			if ( table.kind !== "table" ) {
				continue;
			}
			const dataset       = definitions.get( table.datasetId );
			if ( !dataset ) {
				return null;
			}
			const fields        = new Set( dataset.fields.map( ( field ) => field.id ) );
			const numericFields = new Set(
				dataset.fields.filter( ( field ) => field.type === "number" ).map( ( field ) => field.id )
			);
			if (
				table.fields.some( ( field ) => !fields.has( field.fieldId ) ) ||
				table.fields.some(
					( field ) => field.numberPrefix !== undefined && !numericFields.has( field.fieldId )
				) ||
				table.mobilePinnedFieldIds?.some(
					( fieldId ) => !fields.has( fieldId ) && !isReviewFieldId( fieldId )
				) ||
				table.preFilters?.some( ( filter ) =>
					filter.conditions.some(
						( { fieldId } ) =>
							!fields.has( fieldId ) && !isReviewFieldId( fieldId ) && fieldId !== "reviewStatus"
					)
				) ||
				table.filters.some( ( filter ) => {
					const operators = dataset.capabilities.filters[ filter.fieldId ];
					return !operators || !operators.includes( filter.operator );
				} ) ||
				( table.sort && !dataset.capabilities.sorting.includes( table.sort.fieldId ) )
			) {
				return null;
			}
		}
	}
	return JSON.parse( serializeDashboardConfig( value ) ) as DashboardConfig;
}

export function serializeDashboardConfig( config: DashboardConfig ): string {
	const clean: DashboardConfig = {
		version: DASHBOARD_CONFIG_VERSION,
		activeViewId: config.activeViewId,
		views: config.views.map( ( view ) => ( {
			id: view.id,
			name: view.name,
			items: view.items.map( ( item ) => {
				if ( item.kind === "cards" ) {
					const row = _cardsItem( item );
					if ( !row ) {
						throw new Error( "Invalid summary cards." );
					}
					return row;
				}
				return item.kind === "chart" ? serializeChart( item ) : serializeTable( item );
			} ),
		} ) ),
	};
	return JSON.stringify( clean );
}

function serializeChart( chart: DashboardChartItem ): DashboardChartItem {
	const checked = checkChartConfigShape( chart.config );
	if ( !checked.ok ) {
		throw new Error( `Invalid chart configuration: ${ checked.error }.` );
	}
	return { kind: "chart", id: chart.id, title: chart.title, span: chart.span, config: checked.config };
}

function serializeTable( table: DashboardTableItem ): DashboardTableItem {
	return {
		kind: "table",
		id: table.id,
		title: table.title,
		datasetId: table.datasetId,
		span: table.span,
		visibleRows: table.visibleRows,
		pageSize: table.pageSize,
		refreshSeconds: table.refreshSeconds,
		fields: table.fields.map( ( field ) => ( {
			fieldId: field.fieldId,
			label: field.label,
			width: field.width,
			numberPrefix: field.numberPrefix,
		} ) ),
		filters: table.filters.map( ( filter ) => ( {
			fieldId: filter.fieldId,
			operator: filter.operator,
			value: filter.value,
		} ) ),
		sort: table.sort && { fieldId: table.sort.fieldId, direction: table.sort.direction },
		detailsMode: table.detailsMode,
		reviewFieldIds: table.reviewFieldIds,
		reviewFieldOrder: table.reviewFieldOrder,
		mobileLayout: table.mobileLayout,
		mobilePinnedFieldIds: table.mobilePinnedFieldIds,
		preFilters: table.preFilters?.map( ( filter ) => parsePreFilter( filter ) ),
	};
}

export function pageSizeFor( table: DashboardTableConfig ) {
	return table.pageSize ?? DEFAULT_PAGE_SIZE;
}

// A read fills at least one page. Page sizes stop at 100, the most the
// notifications API returns per request.
export function fetchLimitFor( table: DashboardTableConfig ) {
	return Math.max( DATASET_FETCH_LIMIT, pageSizeFor( table ) );
}

export function defaultTableField( field: DatasetField ): TableFieldConfig {
	const label  = field.label.toLocaleLowerCase();
	const widths = { json: 240, number: 130, boolean: 110, date: 150, text: 180 };
	const width  = label.includes( "region" ) || label.includes( "status" ) ? 120 : widths[ field.type ];
	return { fieldId: field.id, label: field.label, width };
}

export function defaultTableForDataset(
	dataset: DatasetDefinition,
	id: string,
	span: "half" | "full" = "half"
): DashboardTableConfig {
	const defaultFields   = dataset.fields.filter(
		( field ) => field.id !== dataset.recordId && !field.detailOnly && field.available !== false
	);
	const eligibleFields  = defaultFields.length ? defaultFields : dataset.fields;
	const automaticFields = eligibleFields.filter( ( field ) => !field.defaultVisible ).slice( 0, 4 );
	const selectedFields  = eligibleFields
		.filter( ( field ) => field.defaultVisible || automaticFields.includes( field ) )
		.map( defaultTableField );
	return {
		id,
		title: dataset.label,
		datasetId: dataset.id,
		span,
		visibleRows: DEFAULT_VISIBLE_ROWS,
		refreshSeconds: 30,
		fields: selectedFields,
		filters: [],
	};
}

export function tableItem( table: DashboardTableConfig ): DashboardTableItem {
	return { ...table, kind: "table" };
}

export function defaultDashboardConfig( datasets: DatasetDefinition[] ): DashboardConfig {
	const notification = datasets[ 0 ];
	const demo         = datasets[ 1 ] || datasets[ 0 ];
	if ( !notification || !demo ) {
		throw new Error( "At least one dataset is required to build a dashboard." );
	}
	const first        = defaultTableForDataset( notification, "table-notifications", "half" );
	const second       = defaultTableForDataset( demo, "table-demo", "half" );
	const third        = defaultTableForDataset( demo, "table-demo-full", "full" );
	return {
		version: DASHBOARD_CONFIG_VERSION,
		activeViewId: "view-overview",
		views: [ { id: "view-overview", name: "Overview", items: [ first, second, third ].map( tableItem ) } ],
	};
}
