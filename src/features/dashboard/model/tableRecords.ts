import { displayOtherValues, OTHER_VALUES_FIELD_ID } from "@/lib/datasets/fieldDiscovery";
import type { DatasetDefinition, DatasetField, DatasetRecord } from "@/lib/datasets/contracts";
import type { DashboardTableConfig } from "@/lib/dashboard/contracts";
import type { LookupDefinition } from "@/lib/review/types";
import { formatDatasetNumber, formatTimestamp } from "@/lib/i18n/format";
import { validFilterDate, type PreFilterField } from "@/lib/dashboard/preFilters";
import {
	lookupOptions,
	type RecordReviewStatus,
	type ReviewField,
	type ReviewResolution,
} from "../review/model/reviewState";

export type ReviewReader = {
	lookups: LookupDefinition[];
	getReviewStatus: ( datasetId: string, recordId: string ) => RecordReviewStatus | undefined;
	resolve: ( field: ReviewField, recordId: string, record: DatasetRecord ) => ReviewResolution;
};

const REVIEW_STATUS_FIELD_ID = "reviewStatus";
const reviewStatusOptions    = [
	"Needs review",
	"Reviewed",
	"Suggested",
	"Conflict",
	"Parsed",
	"Manual",
	"Confirmed",
	"Dismissed",
	"Unassigned",
];

export function fieldFor( dataset: DatasetDefinition, fieldId: string ): DatasetField | undefined {
	return dataset.fields.find( ( field ) => field.id === fieldId );
}

export function displayValue( value: unknown, field: DatasetField ) {
	if ( value === null || value === undefined || value === "" ) {
		return "—";
	}
	if ( field.format === "plain" ) {
		return String( value );
	}
	if ( field.type === "number" && typeof value === "number" ) {
		return formatDatasetNumber( value, field.format === "integer" );
	}
	if ( field.type === "date" ) {
		if ( typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test( value ) ) {
			return value;
		}
		return formatTimestamp( value as string | number );
	}
	if ( field.type === "json" ) {
		if ( field.id === OTHER_VALUES_FIELD_ID && typeof value === "object" && !Array.isArray( value ) ) {
			return JSON.stringify( displayOtherValues( value as Record<string, unknown> ) );
		}
		try {
			return JSON.stringify( value );
		} catch {
			return String( value );
		}
	}
	return String( value );
}

function valueFrom( record: DatasetRecord, field: DatasetField ) {
	return displayValue( record[ field.id ], field );
}

export function tableValueFrom(
	record: DatasetRecord,
	field: DatasetField,
	setting?: DashboardTableConfig["fields"][number]
) {
	const value = valueFrom( record, field );
	if ( field.type !== "number" || !setting?.numberPrefix || value === "—" ) {
		return value;
	}
	return `${ setting.numberPrefix }${ value }`;
}

function filterTypeFor( field: DatasetField ): PreFilterField["type"] {
	if ( field.type === "boolean" || field.type === "date" || field.type === "number" ) {
		return field.type;
	}
	return "text";
}

export function filterFieldsFor(
	sourceFields: DatasetField[],
	reviewFields: ReviewField[],
	review: ReviewReader,
	statusEnabled: boolean
): PreFilterField[] {
	const fields: PreFilterField[] = sourceFields.map( ( field ) => ( {
		id: field.id,
		label: field.label,
		type: filterTypeFor( field ),
	} ) );
	for ( const field of reviewFields ) {
		const lookup = review.lookups.find( ( item ) => item.id === field.lookupId );
		fields.push( {
			id: field.id,
			label: field.label,
			type: field.type === "lookup" || field.type === "multiple" ? "lookup" : field.type,
			...( lookup ? { options: lookupOptions( lookup ).map( ( option ) => option.label ) } : {} ),
		} );
	}
	if ( statusEnabled ) {
		fields.push( {
			id: REVIEW_STATUS_FIELD_ID,
			label: "Review status",
			type: "lookup",
			options: reviewStatusOptions,
		} );
	}
	return fields;
}

export function sourceFilterValue( record: DatasetRecord, field: DatasetField ) {
	const value = record[ field.id ];
	if ( value === null || value === undefined ) {
		return undefined;
	}
	if ( field.type === "date" ) {
		if ( typeof value === "string" ) {
			const day = value.slice( 0, 10 );
			if ( /^\d{4}-\d{2}-\d{2}/.test( value ) ) {
				if ( !validFilterDate( day ) ) {
					return undefined;
				}
				if ( value.length === 10 ) {
					return day;
				}
				return Number.isFinite( new Date( value ).getTime() ) ? day : undefined;
			}
		}
		const dateValue = field.format === "epoch-ms" && typeof value === "string" ? Number( value ) : value;
		const date      = new Date( dateValue as string | number );
		return Number.isFinite( date.getTime() ) ? date.toISOString().slice( 0, 10 ) : undefined;
	}
	if ( field.type === "json" ) {
		if ( field.id === OTHER_VALUES_FIELD_ID && typeof value === "object" && !Array.isArray( value ) ) {
			return JSON.stringify( displayOtherValues( value as Record<string, unknown> ) );
		}
		try {
			return JSON.stringify( value );
		} catch {
			return String( value );
		}
	}
	return value;
}

export function statusValuesFor(
	review: ReviewReader,
	fields: ReviewField[],
	datasetId: string,
	recordId: string,
	record: DatasetRecord
): string[] {
	const values          = new Set<string>();
	const explicitStatus  = review.getReviewStatus( datasetId, recordId );
	if ( explicitStatus === "needs-review" ) {
		values.add( "Needs review" );
	}
	if ( explicitStatus === "reviewed" ) {
		values.add( "Reviewed" );
	}
	let pendingSuggestion = false;
	for ( const field of fields ) {
		const status = review.resolve( field, recordId, record ).status;
		if ( status === "none" ) {
			values.add( "Unassigned" );
		} else if ( status === "suggested" ) {
			pendingSuggestion = true;
			values.add( "Suggested" );
		} else if ( status === "conflict" ) {
			pendingSuggestion = true;
			values.add( "Conflict" );
		} else if ( status === "parsed" ) {
			values.add( "Parsed" );
		} else if ( status === "manual" ) {
			values.add( "Manual" );
		} else if ( status === "confirmed" ) {
			values.add( "Confirmed" );
		} else if ( status === "dismissed" ) {
			values.add( "Dismissed" );
		}
	}
	if ( explicitStatus === undefined && pendingSuggestion ) {
		values.add( "Needs review" );
	}
	return [ ...values ];
}

export function reviewValueForFilter(
	review: ReviewReader,
	reviewFields: ReviewField[],
	sourceFields: DatasetField[],
	datasetId: string,
	fieldId: string,
	recordId: string,
	record: DatasetRecord
): unknown {
	if ( fieldId === REVIEW_STATUS_FIELD_ID ) {
		return statusValuesFor( review, reviewFields, datasetId, recordId, record );
	}
	const reviewField = reviewFields.find( ( field ) => field.id === fieldId );
	if ( reviewField ) {
		return review.resolve( reviewField, recordId, record ).value;
	}
	const sourceField = sourceFields.find( ( field ) => field.id === fieldId );
	return sourceField ? sourceFilterValue( record, sourceField ) : undefined;
}
