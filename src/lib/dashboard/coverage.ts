import type { Period } from "./periods";
import { validFilterDate, type PreFilterCondition, type PreFilterField } from "./preFilters";

export type ReadExtent = {
	cursor: string | null;
	sourcePartial: boolean;
	stop: "end" | "page" | "cap" | "stalled" | "boundary";
};
export type Coverage   = ReadExtent & {
	loaded: number;
	oldest?: string;
	oldestFieldLabel?: string;
	incomplete: boolean;
	notReached: boolean;
};

function _oldestOrderedDay<T>(
	records: readonly T[],
	field: string,
	value: ( record: T, field: string ) => unknown
) {
	let oldest: string | undefined;
	for ( const record of records ) {
		const day = value( record, field );
		if ( !validFilterDate( day ) || ( oldest && day > oldest ) ) {
			return undefined;
		}
		oldest    = day;
	}
	return oldest;
}

/** Describes the loaded records before filtering. Even ordered dates say nothing about the next page. */
export function coverageFor<T>(
	read: ReadExtent,
	records: readonly T[],
	periods: ReadonlyMap<PreFilterCondition, Period>,
	{
		fields,
		defaultField,
	}: { fields: readonly Pick<PreFilterField, "id" | "label">[]; defaultField?: string },
	value: ( record: T, field: string ) => unknown
): Coverage {
	const incomplete =
		read.sourcePartial || ( read.stop !== "boundary" && ( read.cursor !== null || read.stop !== "end" ) );
	const base       = { ...read, loaded: records.length, incomplete, notReached: false };
	if ( !incomplete ) {
		return base;
	}
	const endByField = new Map<string, string>();
	for ( const [ { fieldId }, range ] of periods ) {
		const end = endByField.get( fieldId );
		if ( !end || range.end < end ) {
			endByField.set( fieldId, range.end );
		}
	}

	const fieldIds         = [ ...endByField.keys() ].sort();
	if ( !fieldIds.length && defaultField ) {
		fieldIds.push( defaultField );
	}
	const extents          = fieldIds.flatMap( ( fieldId ) => {
		const oldest = _oldestOrderedDay( records, fieldId, value );
		if ( oldest === undefined ) {
			return [];
		}
		const end    = endByField.get( fieldId );
		return [ { fieldId, oldest, notReached: end !== undefined && oldest >= end } ];
	} );
	// If a period was not reached, show the extent that explains the warning.
	const shown            = extents.find( ( extent ) => extent.notReached ) ?? extents[ 0 ];
	if ( !shown ) {
		return base;
	}
	const oldestFieldLabel =
		fieldIds.length > 1 ? fields.find( ( field ) => field.id === shown.fieldId )?.label : undefined;
	return { ...base, oldest: shown.oldest, notReached: shown.notReached, oldestFieldLabel };
}
