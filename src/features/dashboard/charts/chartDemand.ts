import type { DatasetBinding } from "@/lib/datasets/contracts";
import type { ChartConfig } from "@/lib/charts/chartTypes";
import { readBound, type ReadBound } from "@/lib/dashboard/orderedRead";

import type { PreFilterCondition } from "@/lib/dashboard/preFilters";
import { MAX_IMPORT_RECORDS } from "@/lib/datasets/contracts";
import { planPeriods, shiftDay, type Period } from "@/lib/dashboard/periods";

export const DATED_CARD_LIMIT = 5000;
export type ReadNeed          = { cap: number; bound?: ReadBound; scope?: { zone: string; periods: Period[] } };

export function readNeedKey( need: ReadNeed ) {
	return JSON.stringify( [ need.cap, need.bound, need.scope ] );
}

export function cardNeed(
	binding: DatasetBinding | undefined,
	filters: readonly PreFilterCondition[],
	zone: string,
	today: string
): ReadNeed {
	const dateFilters = filters.filter( ( rule ) =>
		[ "before", "after", "pastDays", "thisMonth", "lastMonth" ].includes( rule.operator )
	);
	if ( !binding?.dataset.capabilities.refresh || binding.savedAt || !dateFilters.length ) {
		return { cap: MAX_IMPORT_RECORDS };
	}
	const field       = binding.dataset.capabilities.newestFirstBy;
	const periods     = planPeriods( dateFilters, today );
	const scope       = { zone, periods: [ ...periods.values() ] };
	const starts      = [];
	for ( const [ rule, period ] of periods ) {
		if ( rule.fieldId === field ) {
			starts.push( period.start );
		}
	}
	for ( const rule of dateFilters ) {
		if ( rule.operator === "after" && rule.fieldId === field ) {
			starts.push( shiftDay( rule.value, 1 ) );
		}
	}
	const start       = starts.sort().at( -1 );
	const bound       = field && start ? { field, start, zone, today } : undefined;
	return { cap: DATED_CARD_LIMIT, bound, scope };
}

export function sharedDemand(
	bindings: ReadonlyMap<string, DatasetBinding>,
	charts: ReadonlyMap<string, ReadBound | undefined>,
	cards: readonly { datasetId: string; filters: readonly PreFilterCondition[] }[],
	zone: string,
	today: string
) {
	const wanted = new Map<string, ReadNeed[]>();
	for ( const [ id, bound ] of charts ) {
		wanted.set( id, [ { cap: MAX_IMPORT_RECORDS, bound } ] );
	}
	for ( const { datasetId, filters } of cards ) {
		const need  = cardNeed( bindings.get( datasetId ), filters, zone, today );
		const needs = wanted.get( datasetId ) ?? [];
		if ( !needs.some( ( item ) => readNeedKey( item ) === readNeedKey( need ) ) ) {
			needs.push( need );
			wanted.set( datasetId, needs );
		}
	}
	return wanted;
}

export function chartDemand(
	bindings: ReadonlyMap<string, DatasetBinding>,
	charts: readonly ChartConfig[],
	preview: string,
	zone: string,
	today: string
) {
	const wanted = new Map<string, ReadBound | undefined>();
	for ( const { datasetId, filters } of charts ) {
		const bound   = readBound( bindings.get( datasetId ), filters, zone, today );
		const current = wanted.get( datasetId );
		if ( !wanted.has( datasetId ) || !bound || ( current && bound.start < current.start ) ) {
			wanted.set( datasetId, bound );
		}
	}
	if ( preview ) {
		wanted.set( preview, undefined );
	}
	return wanted;
}
