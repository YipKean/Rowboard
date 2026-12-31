import { dayReader, defaultZone } from "@/lib/dashboard/days";
import type { ChartDataset, ChartField, ChartFieldValue, ChartRecord } from "@/lib/charts/chartTypes";
import type { DatasetDefinition, DatasetRecord } from "@/lib/datasets/contracts";
import type { ReviewField } from "../review/model/reviewState";
import { filterFieldsFor, reviewValueForFilter, type ReviewReader } from "./tableRecords";

// Charts plot what table pre-filters can name, so one list of source fields
// feeds the axes, the filters and the records.
function configurableSourceFields( dataset: DatasetDefinition ) {
	return dataset.fields.filter( ( field ) => !field.detailOnly && field.available !== false );
}

function reviewAxisField( field: ReviewField ): ChartField | null {
	if ( field.type === "multiple" || field.type === "boolean" ) {
		return null;
	}
	return {
		id: field.id,
		label: field.label,
		// A single lookup groups by its chosen option, so it reads as text.
		type: field.type === "lookup" ? "text" : field.type,
		...( field.type === "number" && field.numberPrefix ? { prefix: field.numberPrefix } : {} ),
	};
}

export function chartDatasetFor(
	dataset: DatasetDefinition,
	reviewFields: ReviewField[],
	review: ReviewReader
): ChartDataset {
	const source             = configurableSourceFields( dataset );
	const axes: ChartField[] = [];
	for ( const field of source ) {
		if ( field.type === "date" || field.type === "number" || field.type === "text" ) {
			axes.push( { id: field.id, label: field.label, type: field.type } );
		}
	}
	for ( const field of reviewFields ) {
		const axis = reviewAxisField( field );
		if ( axis ) {
			axes.push( axis );
		}
	}
	return {
		id: dataset.id,
		label: dataset.label,
		fields: axes,
		...( dataset.money && { money: dataset.money } ),
		newestFirstBy: dataset.capabilities.newestFirstBy,
		filterFields: filterFieldsFor( source, reviewFields, review, true ),
	};
}

function chartValue( value: unknown ): ChartFieldValue {
	if ( typeof value === "string" || typeof value === "number" || typeof value === "boolean" ) {
		return value;
	}
	if ( Array.isArray( value ) && value.every( ( item ) => typeof item === "string" ) ) {
		return value;
	}
	return null;
}

// Values come through the same function table pre-filters use, so a source
// timestamp is its dashboard day and a lookup or Review status matches the tables.
export function chartRecordsFor(
	dataset: DatasetDefinition,
	chartDataset: ChartDataset,
	records: readonly DatasetRecord[],
	reviewFields: ReviewField[],
	review: ReviewReader,
	zone = defaultZone
): ChartRecord[] {
	const day    = dayReader( zone );
	const source = configurableSourceFields( dataset );
	return records.map( ( record ) => {
		const id                            = String( record[ dataset.recordId ] );
		const values: ChartRecord["values"] = {};
		for ( const field of chartDataset.filterFields ) {
			values[ field.id ] = chartValue(
				reviewValueForFilter( review, reviewFields, source, dataset.id, field.id, id, record, day )
			);
		}
		return { id, values };
	} );
}
