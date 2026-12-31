import type { ChartConfig } from "@/lib/charts/chartTypes";
import type { DashboardViewConfig, DashboardViewItem } from "@/lib/dashboard/contracts";
import type { ReviewField } from "../review/model/reviewState";

export type ReplacementImpactView = { view: DashboardViewConfig; state: "saved" | "draft" };

export type ReplacementImpactLabelKey =
	| "savedView"
	| "draftView"
	| "impactColumn"
	| "impactSourceFilter"
	| "impactSort"
	| "impactPreFilter"
	| "impactMobilePin"
	| "impactSmartLookup"
	| "impactNumberField"
	| "impactChartGroup"
	| "impactChartMeasure"
	| "impactChartAxis"
	| "impactChartFilter"
	| "impactCardMeasure"
	| "impactCardFilter";

function addChartReferences(
	config: ChartConfig,
	context: string,
	add: ( fieldId: string, reference: string ) => void,
	label: ( key: ReplacementImpactLabelKey, field?: string ) => string
) {
	if ( config.mode === "summary" ) {
		add( config.group.fieldId, `${ context }: ${ label( "impactChartGroup" ) }` );
		if ( config.measure.calc !== "count" ) {
			add( config.measure.fieldId, `${ context }: ${ label( "impactChartMeasure" ) }` );
		}
	} else {
		add( config.xFieldId, `${ context }: ${ label( "impactChartAxis" ) }` );
		add( config.yFieldId, `${ context }: ${ label( "impactChartAxis" ) }` );
	}
	for ( const filter of config.filters ) {
		add( filter.fieldId, `${ context }: ${ label( "impactChartFilter" ) }` );
	}
}

function addCardsReferences(
	item: Extract<DashboardViewItem, { kind: "cards" }>,
	datasetId: string,
	context: string,
	add: ( fieldId: string, reference: string ) => void,
	label: ( key: ReplacementImpactLabelKey, field?: string ) => string
) {
	for ( const card of item.cards ) {
		if ( card.datasetId !== datasetId ) {
			continue;
		}
		const cardContext = `${ context } / ${ card.name }`;
		if ( card.measure.calc !== "count" ) {
			add( card.measure.fieldId, `${ cardContext }: ${ label( "impactCardMeasure" ) }` );
		}
		for ( const filter of card.filters ) {
			add( filter.fieldId, `${ cardContext }: ${ label( "impactCardFilter" ) }` );
		}
	}
}

function addTableReferences(
	table: Extract<DashboardViewItem, { kind: "table" }>,
	context: string,
	add: ( fieldId: string, reference: string ) => void,
	label: ( key: ReplacementImpactLabelKey, field?: string ) => string
) {
	for ( const field of table.fields ) {
		add( field.fieldId, `${ context }: ${ label( "impactColumn" ) }` );
	}
	for ( const filter of table.filters ) {
		add( filter.fieldId, `${ context }: ${ label( "impactSourceFilter" ) }` );
	}
	if ( table.sort ) {
		add( table.sort.fieldId, `${ context }: ${ label( "impactSort" ) }` );
	}
	for ( const filter of table.preFilters ?? [] ) {
		for ( const condition of filter.conditions ) {
			add( condition.fieldId, `${ context }: ${ label( "impactPreFilter" ) }` );
		}
	}
	for ( const fieldId of table.mobilePinnedFieldIds ?? [] ) {
		add( fieldId, `${ context }: ${ label( "impactMobilePin" ) }` );
	}
}

function addReviewFieldReferences(
	fields: readonly ReviewField[],
	datasetId: string,
	add: ( fieldId: string, reference: string ) => void,
	label: ( key: ReplacementImpactLabelKey, field?: string ) => string
) {
	for ( const field of fields ) {
		if ( field.datasetId !== datasetId ) {
			continue;
		}
		for ( const fieldId of field.settings?.sourceFieldIds ?? [] ) {
			add( fieldId, label( "impactSmartLookup", field.label ) );
		}
		for ( const fieldId of [ field.parseFrom, ...( field.negativeWhen ?? [] ).map( ( item ) => item.fieldId ) ] ) {
			if ( fieldId ) {
				add( fieldId, label( "impactNumberField", field.label ) );
			}
		}
	}
}

function addItemReferences(
	item: DashboardViewItem,
	viewName: string,
	datasetId: string,
	items: string[],
	add: ( fieldId: string, reference: string ) => void,
	label: ( key: ReplacementImpactLabelKey, field?: string ) => string
) {
	const context = `${ viewName } · ${ item.title }`;
	if ( item.kind === "table" ) {
		if ( item.datasetId === datasetId ) {
			items.push( context );
			addTableReferences( item, context, add, label );
		}
		return;
	}
	if ( item.kind === "chart" ) {
		if ( item.config.datasetId === datasetId ) {
			items.push( context );
			addChartReferences( item.config, context, add, label );
		}
		return;
	}
	for ( const card of item.cards ) {
		if ( card.datasetId === datasetId ) {
			items.push( `${ context } / ${ card.name }` );
		}
	}
	addCardsReferences( item, datasetId, context, add, label );
}

export function replacementImpactsFor(
	views: readonly ReplacementImpactView[],
	fields: readonly ReviewField[],
	datasetId: string,
	label: ( key: ReplacementImpactLabelKey, field?: string ) => string
) {
	const references      = new Map<string, Set<string>>();
	const items: string[] = [];
	const add             = ( fieldId: string, reference: string ) => {
		const entries = references.get( fieldId ) ?? new Set<string>();
		entries.add( reference );
		references.set( fieldId, entries );
	};
	for ( const { view, state } of views ) {
		const viewName = `${ view.name } (${ label( `${ state }View` ) })`;
		for ( const item of view.items ) {
			addItemReferences( item, viewName, datasetId, items, add, label );
		}
	}
	addReviewFieldReferences( fields, datasetId, add, label );
	return {
		references: Object.fromEntries( [ ...references ].map( ( [ fieldId, entries ] ) => [ fieldId, [ ...entries ] ] ) ),
		items,
	};
}
