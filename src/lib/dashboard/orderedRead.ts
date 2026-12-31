import type { DatasetBinding, DatasetDefinition, DatasetRecord } from "../datasets/contracts";
import { dayInZone, timestamp } from "./days";
import { planPeriods } from "./periods";
import type { PreFilterCondition } from "./preFilters";

export type ReadBound = { field: string; start: string; zone: string; today: string };

export function readBound(
	binding: DatasetBinding | undefined,
	filters: readonly PreFilterCondition[],
	zone: string,
	today: string
): ReadBound | undefined {
	const field  = binding?.dataset.capabilities.newestFirstBy;
	if ( !field || binding?.savedAt || !binding?.dataset.capabilities.refresh ) {
		return;
	}
	const starts = [ ...planPeriods( filters, today ) ]
		.filter( ( [ rule ] ) => rule.fieldId === field )
		.map( ( [ , period ] ) => period.start );
	const start  = starts.sort()[ 0 ];
	return start ? { field, start, zone, today } : undefined;
}

// Check the entire fetched page before trusting a boundary, including its join with the preceding page.
export function orderedWindow( dataset: DatasetDefinition, bound?: ReadBound ) {
	let previous = Infinity;
	const format = dataset.fields.find( ( field ) => field.id === bound?.field )?.format;
	return ( records: readonly DatasetRecord[] ) => {
		if ( !bound || dataset.capabilities.newestFirstBy !== bound.field ) {
			return "open";
		}
		for ( const record of records ) {
			const instant = timestamp( record[ bound.field ], format );
			if ( !Number.isFinite( instant ) || instant > previous ) {
				return "invalid";
			}
			previous      = instant;
		}
		const oldest = dayInZone( previous, bound.zone );
		return oldest && oldest < bound.start ? "boundary" : "open";
	};
}
