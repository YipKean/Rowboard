import { dayReader, defaultZone, timestamp } from "@/lib/dashboard/days";
import { validFilterDate } from "@/lib/dashboard/preFilters";
import {
	checkDatasetRequest,
	DatasetReadError,
	type DatasetDefinition,
	type DatasetFilter,
	type DatasetRecord,
	type DatasetSession,
	type DatasetSort,
	type FieldType,
	type FilterOperator,
} from "./contracts";
import { locale } from "@/lib/i18n/messages";

const textOrder = new Intl.Collator( locale );

function _dateTime( value: unknown, format?: string ) {
	// Calendar labels keep their historical UTC midnight position in exact comparisons and sorts.
	return validFilterDate( value ) ? Date.parse( value ) : timestamp( value, format );
}

function matchesDate(
	value: unknown,
	operator: FilterOperator,
	query: string,
	day: ReturnType<typeof dayReader>,
	format?: string
) {
	if ( /^\d{4}-\d{2}-\d{2}$/.test( query ) ) {
		const left = day( value, format ),
			right = day( query );
		if ( !left || !right ) {
			return false;
		}
		if ( operator === "equals" ) {
			return left === right;
		}
		return operator === "greaterThan" ? left > right : left < right;
	}
	const time   = _dateTime( value, format );
	const target = timestamp( query );
	if ( !Number.isFinite( time ) || !Number.isFinite( target ) ) {
		return false;
	}

	if ( operator === "equals" ) {
		return time === target;
	}
	return operator === "greaterThan" ? time > target : time < target;
}

function compareValue(
	value: unknown,
	fieldType: string,
	operator: FilterOperator,
	query: string,
	day: ReturnType<typeof dayReader>,
	format?: string
) {
	if ( value === null || value === undefined ) {
		return operator === "equals" && query === "";
	}
	if ( fieldType === "date" ) {
		return matchesDate( value, operator, query, day, format );
	}
	if ( operator === "contains" || operator === "startsWith" ) {
		if ( typeof value !== "string" ) {
			return false;
		}
		const source = value.toLocaleLowerCase();
		const target = query.toLocaleLowerCase();
		return operator === "contains" ? source.includes( target ) : source.startsWith( target );
	}
	if ( operator === "equals" ) {
		if ( fieldType === "number" ) {
			return (
				typeof value === "number" &&
				query.trim() !== "" &&
				Number.isFinite( Number( query ) ) &&
				value === Number( query )
			);
		}
		if ( fieldType === "boolean" ) {
			return String( value ) === query;
		}
		return String( value ).toLocaleLowerCase() === query.toLocaleLowerCase();
	}
	if ( query.trim() === "" ) {
		return false;
	}
	const left  = Number( value );
	const right = Number( query );
	if ( !Number.isFinite( left ) || !Number.isFinite( right ) ) {
		return false;
	}
	return operator === "greaterThan" ? left > right : left < right;
}

function matchesFilters(
	record: DatasetRecord,
	filters: readonly DatasetFilter[],
	fields: ReadonlyMap<string, string>,
	day: ReturnType<typeof dayReader>,
	formats: ReadonlyMap<string, string | undefined>
) {
	return filters.every( ( filter ) =>
		compareValue(
			record[ filter.fieldId ],
			fields.get( filter.fieldId ) ?? "text",
			filter.operator,
			filter.value,
			day,
			formats.get( filter.fieldId )
		)
	);
}

function sortValue( value: unknown, type: FieldType | undefined, format?: string ) {
	if ( value === null || value === undefined ) {
		return null;
	}
	if ( type === "date" ) {
		const time = _dateTime( value, format );
		return Number.isFinite( time ) ? time : null;
	}
	return typeof value === "string" ? value : Number( value );
}

function sortRecords(
	records: DatasetRecord[],
	{ fieldId, direction }: DatasetSort,
	type: FieldType | undefined,
	format?: string
) {
	return records
		.map( ( record ) => ( { record, value: sortValue( record[ fieldId ], type, format ) } ) )
		.sort( ( left, right ) => {
			if ( left.value === null ) {
				return right.value === null ? 0 : 1;
			}
			if ( right.value === null ) {
				return -1;
			}
			const order =
				typeof left.value === "number" && typeof right.value === "number"
					? left.value - right.value
					: textOrder.compare( String( left.value ), String( right.value ) );
			return direction === "ascending" ? order : -order;
		} )
		.map( ( { record } ) => record );
}

// Fields a snapshot can sort by: every visible primitive field except the record ID.
export function snapshotSorting( dataset: DatasetDefinition ) {
	return dataset.fields
		.filter(
			( field ) =>
				field.id !== dataset.recordId &&
				!field.detailOnly &&
				field.available !== false &&
				field.type !== "json"
		)
		.map( ( field ) => field.id );
}

/** Reads a fixed list of records: filters and sorts the whole list and returns it as one page. */
export function snapshotSession(
	dataset: DatasetDefinition,
	records: readonly DatasetRecord[],
	zone = defaultZone
): DatasetSession {
	const formats     = new Map( dataset.fields.map( ( field ) => [ field.id, field.format ] ) );
	const fieldTypes  = new Map( dataset.fields.map( ( field ) => [ field.id, field.type ] ) );
	const recordsById = new Map( records.map( ( record ) => [ String( record[ dataset.recordId ] ), record ] ) );
	return {
		read: async ( request, signal ) => {
			if ( signal.aborted ) {
				throw new DOMException( "The request was aborted.", "AbortError" );
			}
			checkDatasetRequest( request, dataset.capabilities );
			const day      = dayReader( zone );
			const filtered = records.filter( ( record ) =>
				matchesFilters( record, request.filters, fieldTypes, day, formats )
			);
			const sort     = request.sort;
			return {
				records: sort
					? sortRecords( filtered, sort, fieldTypes.get( sort.fieldId ), formats.get( sort.fieldId ) )
					: filtered,
				nextCursor: null,
			};
		},
		readDetail: async ( recordId, signal ) => {
			if ( signal.aborted ) {
				throw new DOMException( "The request was aborted.", "AbortError" );
			}
			const record = recordsById.get( recordId );
			if ( !record ) {
				throw new DatasetReadError( "missing-record", "The snapshot record was not found." );
			}
			return record;
		},
	};
}
