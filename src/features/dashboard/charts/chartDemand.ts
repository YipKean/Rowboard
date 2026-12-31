import type { DatasetBinding } from "@/lib/datasets/contracts";
import type { ChartConfig } from "@/lib/charts/chartTypes";
import { readBound, type ReadBound } from "@/lib/dashboard/orderedRead";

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
