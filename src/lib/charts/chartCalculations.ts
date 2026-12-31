import { planPeriods } from "@/lib/dashboard/periods";
import { coverageFor, type ReadExtent } from "@/lib/dashboard/coverage";
import { matchesPreFilter, validFilterDate, type PreFilterCondition } from "@/lib/dashboard/preFilters";
import {
	type ChartConfig,
	type ChartDataset,
	type ChartFieldType,
	type ChartFieldValue,
	type ChartGrouping,
	type ChartMeasure,
	type ChartRecord,
	type IndividualChartConfig,
	type SummaryChartConfig,
} from "./chartTypes";
import { intervalScheme, type BucketScheme, type ChartBound } from "./chartBuckets";

export const MAX_INTERVAL_BUCKETS = 200;
export const MISSING_GROUP_KEY    = "missing";
export const MISSING_GROUP_LABEL  = "(Missing)";

export type SummaryGroup          = {
	key: string;
	label: string;
	// Half-open [lower, upper). Dates are YYYY-MM-DD; null when not bucketed.
	lower: ChartBound | null;
	upper: ChartBound | null;
	recordIds: string[];
	count: number;
	usableCount: number;
	// null is a gap: a populated group with no usable measure values.
	value: number | null;
};
export type SummaryChartResult    = {
	status: "ok";
	mode: "summary";
	groupAxis: "x" | "y";
	recordCount: number;
	groups: SummaryGroup[];
};
export type TooManyGroupsResult   = { status: "too-many-groups"; count: number; limit: number };
export type IndividualPoint       = {
	key: string;
	x: string | number;
	y: string | number;
	// Points with identical x and y merge into one that keeps every record.
	recordIds: string[];
	count: number;
};
export type IndividualChartResult = {
	status: "ok";
	mode: "individual";
	recordCount: number;
	points: IndividualPoint[];
	omittedCount: number;
};
export type ChartResult           = SummaryChartResult | IndividualChartResult | TooManyGroupsResult;

type GroupDraft = {
	key: string;
	label: string;
	lower: ChartBound | null;
	upper: ChartBound | null;
	records: ChartRecord[];
};
type Placed     = { record: ChartRecord; value: string | number };

// A value is a group key only when it is usable for its field type.
function usableValue( value: ChartFieldValue | undefined, type: ChartFieldType ): string | number | null {
	if ( type === "number" ) {
		return typeof value === "number" && Number.isFinite( value ) ? value : null;
	}
	if ( type === "date" ) {
		return typeof value === "string" && validFilterDate( value ) ? value : null;
	}
	return typeof value === "string" && value.trim() ? value : null;
}

function compareValues( first: string | number, second: string | number, type: ChartFieldType ) {
	if ( typeof first === "number" && typeof second === "number" ) {
		return first - second;
	}
	const [ a, b ] = [ String( first ), String( second ) ];
	if ( type === "date" ) {
		// One fixed format, so plain ordering is chronological.
		return a < b ? -1 : a > b ? 1 : 0;
	}
	return a.localeCompare( b );
}

function addTo<Key>( map: Map<Key, ChartRecord[]>, key: Key, record: ChartRecord ) {
	const list = map.get( key );
	if ( list ) {
		list.push( record );
	} else {
		map.set( key, [ record ] );
	}
}

export function filterChartRecords(
	records: readonly ChartRecord[],
	filters: readonly PreFilterCondition[],
	periods?: ReturnType<typeof planPeriods>
): ChartRecord[] {
	if ( filters.length === 0 ) {
		return [ ...records ];
	}
	const filter = { id: "chart", label: "Chart", enabled: true, conditions: [ ...filters ] };
	return records.filter( ( record ) => matchesPreFilter( filter, ( fieldId ) => record.values[ fieldId ], periods ) );
}

function exactGroups( placed: Placed[], type: ChartFieldType ): GroupDraft[] {
	const byValue = new Map<string | number, ChartRecord[]>();
	for ( const { record, value } of placed ) {
		addTo( byValue, value, record );
	}
	return [ ...byValue ]
		.sort( ( [ first ], [ second ] ) => compareValues( first, second, type ) )
		.map( ( [ value, records ] ) => ( {
			key: `value:${ value }`,
			label: String( value ),
			lower: null,
			upper: null,
			records,
		} ) );
}

function intervalGroups( placed: Placed[], scheme: BucketScheme ): GroupDraft[] | TooManyGroupsResult {
	const byIndex              = new Map<bigint, ChartRecord[]>();
	for ( const { record, value } of placed ) {
		addTo( byIndex, scheme.indexOf( value ), record );
	}
	if ( byIndex.size === 0 ) {
		return [];
	}
	const indexes              = [ ...byIndex.keys() ];
	const first                = indexes.reduce( ( a, b ) => ( b < a ? b : a ) );
	const last                 = indexes.reduce( ( a, b ) => ( b > a ? b : a ) );
	const count                = last - first + 1n;
	if ( count > BigInt( MAX_INTERVAL_BUCKETS ) ) {
		return { status: "too-many-groups", count: Number( count ), limit: MAX_INTERVAL_BUCKETS };
	}
	const groups: GroupDraft[] = [];
	for ( let index = first; index <= last; index++ ) {
		const { label, lower, upper } = scheme.describe( index );
		groups.push( { key: `bucket:${ index }`, label, lower, upper, records: byIndex.get( index ) ?? [] } );
	}
	return groups;
}

function groupRecords(
	records: readonly ChartRecord[],
	grouping: ChartGrouping,
	type: ChartFieldType
): GroupDraft[] | TooManyGroupsResult {
	const placed: Placed[]       = [];
	const missing: ChartRecord[] = [];
	for ( const record of records ) {
		const value = usableValue( record.values[ grouping.fieldId ], type );
		if ( value === null ) {
			missing.push( record );
		} else {
			placed.push( { record, value } );
		}
	}
	const groups                 =
		grouping.interval && type !== "text"
			? intervalGroups( placed, intervalScheme( grouping.interval, type ) )
			: exactGroups( placed, type );
	if ( !Array.isArray( groups ) || missing.length === 0 ) {
		return groups;
	}
	return [
		...groups,
		{ key: MISSING_GROUP_KEY, label: MISSING_GROUP_LABEL, lower: null, upper: null, records: missing },
	];
}

export function measureRecords(
	records: readonly ChartRecord[],
	measure: ChartMeasure
): { count: number; usableCount: number; value: number | null } {
	const count              = records.length;
	if ( measure.calc === "count" ) {
		return { count, usableCount: count, value: count };
	}
	const usable             = records
		.map( ( record ) => record.values[ measure.fieldId ] )
		.filter( ( value ): value is number => typeof value === "number" && Number.isFinite( value ) );
	const total              = usable.reduce( ( sum, value ) => sum + value, 0 );
	let value: number | null = null;
	if ( measure.calc === "average" ) {
		value = usable.length > 0 ? total / usable.length : null;
	} else if ( usable.length > 0 ) {
		value = total;
	} else if ( count === 0 ) {
		// Only an empty interval reads as zero; a populated group is a gap.
		value = 0;
	}
	return { count, usableCount: usable.length, value };
}

function measureGroup( draft: GroupDraft, measure: ChartMeasure ): SummaryGroup {
	const recordIds = draft.records.map( ( record ) => record.id );
	return {
		key: draft.key,
		label: draft.label,
		lower: draft.lower,
		upper: draft.upper,
		recordIds,
		...measureRecords( draft.records, measure ),
	};
}

function fieldType( dataset: ChartDataset, fieldId: string ): ChartFieldType {
	return dataset.fields.find( ( field ) => field.id === fieldId )?.type ?? "text";
}

function summarize(
	records: ChartRecord[],
	config: SummaryChartConfig,
	dataset: ChartDataset
): SummaryChartResult | TooManyGroupsResult {
	const groups = groupRecords( records, config.group, fieldType( dataset, config.group.fieldId ) );
	if ( !Array.isArray( groups ) ) {
		return groups;
	}
	return {
		status: "ok",
		mode: "summary",
		groupAxis: config.groupAxis,
		recordCount: records.length,
		groups: groups.map( ( group ) => measureGroup( group, config.measure ) ),
	};
}

function individualPoints(
	records: ChartRecord[],
	config: IndividualChartConfig,
	dataset: ChartDataset
): IndividualChartResult {
	const xType      = fieldType( dataset, config.xFieldId );
	const yType      = fieldType( dataset, config.yFieldId );
	const merged     = new Map<string, IndividualPoint>();
	let omittedCount = 0;
	for ( const record of records ) {
		const x      = usableValue( record.values[ config.xFieldId ], xType );
		const y      = usableValue( record.values[ config.yFieldId ], yType );
		if ( x === null || y === null ) {
			omittedCount += 1;
			continue;
		}
		const key    = JSON.stringify( [ x, y ] );
		const point  = merged.get( key ) ?? { key, x, y, recordIds: [], count: 0 };
		point.recordIds.push( record.id );
		point.count += 1;
		merged.set( key, point );
	}
	const points     = [ ...merged.values() ].sort(
		( a, b ) => compareValues( a.x, b.x, xType ) || compareValues( a.y, b.y, yType )
	);
	return { status: "ok", mode: "individual", recordCount: records.length, points, omittedCount };
}

// The chart's own filters narrow the full dataset first. Table pages and
// other charts are never inputs.
export function calculateChart(
	records: readonly ChartRecord[],
	config: ChartConfig,
	dataset: ChartDataset,
	today = ""
): ChartResult {
	const matching = filterChartRecords( records, config.filters, planPeriods( config.filters, today ) );
	return calculateChartFromFilteredRecords( matching, config, dataset );
}

// Hosts that also need the matching count can filter once and share these
// records with both the count and the chart calculation.
export function calculateChartFromFilteredRecords(
	records: readonly ChartRecord[],
	config: ChartConfig,
	dataset: ChartDataset
): ChartResult {
	return config.mode === "summary"
		? summarize( [ ...records ], config, dataset )
		: individualPoints( [ ...records ], config, dataset );
}

export function chartRead(
	records: readonly ChartRecord[],
	config: ChartConfig,
	dataset: ChartDataset,
	today: string,
	extent?: ReadExtent
) {
	const periods  = planPeriods( config.filters, today );
	const coverage =
		extent &&
		coverageFor(
			extent,
			records,
			periods,
			{
				fields: dataset.filterFields,
				defaultField: dataset.fields.find( ( field ) => field.type === "date" )?.id,
			},
			( record, field ) => record.values[ field ]
		);
	const matching = filterChartRecords( records, config.filters, periods );
	return {
		result: calculateChartFromFilteredRecords( matching, config, dataset ),
		matching: matching.length,
		coverage,
	};
}
