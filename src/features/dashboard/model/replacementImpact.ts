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
	| "impactChartFilter";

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
			const itemDatasetId = item.kind === "table" ? item.datasetId : item.config.datasetId;
			if ( itemDatasetId !== datasetId ) {
				continue;
			}
			const context       = `${ viewName } · ${ item.title }`;
			items.push( context );
			if ( item.kind === "table" ) {
				addTableReferences( item, context, add, label );
				continue;
			}
			addChartReferences( item.config, context, add, label );
		}
	}
	addReviewFieldReferences( fields, datasetId, add, label );
	return {
		references: Object.fromEntries( [ ...references ].map( ( [ fieldId, entries ] ) => [ fieldId, [ ...entries ] ] ) ),
		items,
	};
}
