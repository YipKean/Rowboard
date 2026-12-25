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

function dateTime( value: unknown ) {
	return typeof value === "number" ? value : Date.parse( String( value ) );
}

function matchesDate( value: unknown, operator: FilterOperator, query: string ) {
	const time       = dateTime( value );
	const target     = Date.parse( query );
	if ( !Number.isFinite( time ) || !Number.isFinite( target ) ) {
		return false;
	}
	const day        = 86_400_000;
	const comparable = /^\d{4}-\d{2}-\d{2}$/.test( query ) ? Math.floor( time / day ) * day : time;
	if ( operator === "equals" ) {
		return comparable === target;
	}
	return operator === "greaterThan" ? comparable > target : comparable < target;
}

function compareValue( value: unknown, fieldType: string, operator: FilterOperator, query: string ) {
	if ( value === null || value === undefined ) {
		return operator === "equals" && query === "";
	}
	if ( fieldType === "date" ) {
		return matchesDate( value, operator, query );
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
	fields: ReadonlyMap<string, string>
) {
	return filters.every( ( filter ) =>
		compareValue(
			record[ filter.fieldId ],
			fields.get( filter.fieldId ) ?? "text",
			filter.operator,
			filter.value
		)
	);
}

function sortValue( value: unknown, type: FieldType | undefined ) {
	if ( value === null || value === undefined ) {
		return null;
	}
	if ( type === "date" ) {
		const time = dateTime( value );
		return Number.isFinite( time ) ? time : null;
	}
	return typeof value === "string" ? value : Number( value );
}

function sortRecords(
	records: DatasetRecord[],
	{ fieldId, direction }: DatasetSort,
	type: FieldType | undefined
) {
	return records
		.map( ( record ) => ( { record, value: sortValue( record[ fieldId ], type ) } ) )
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
	records: readonly DatasetRecord[]
): DatasetSession {
	const fieldTypes  = new Map( dataset.fields.map( ( field ) => [ field.id, field.type ] ) );
	const recordsById = new Map( records.map( ( record ) => [ String( record[ dataset.recordId ] ), record ] ) );
	return {
		read: async ( request, signal ) => {
			if ( signal.aborted ) {
				throw new DOMException( "The request was aborted.", "AbortError" );
			}
			checkDatasetRequest( request, dataset.capabilities );
			const filtered = records.filter( ( record ) => matchesFilters( record, request.filters, fieldTypes ) );
			const sort     = request.sort;
			return {
				records: sort ? sortRecords( filtered, sort, fieldTypes.get( sort.fieldId ) ) : filtered,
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
