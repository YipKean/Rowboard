import { conditionDraft, conditionOf, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import {
	MAX_DATE_INTERVAL_SIZE,
	type ChartConfig,
	type ChartDataset,
	type ChartField,
	type ChartFieldType,
	type ChartSettings,
	type DateInterval,
} from "./chartTypes";

// The editor works on strings and loose selections. A draft only becomes a
// ChartConfig through checkChartConfig, so what is previewed, enabled for
// saving and stored is the same validated value.
export const COUNT_CHOICE = "__count__";

export type IntervalDraft = { enabled: boolean; size: string; unit: DateInterval["unit"] };
export type ChartDraft    = {
	// Blank means "name it from the settings".
	title: string;
	span: "half" | "full";
	datasetId: string;
	mode: "summary" | "individual";
	groupAxis: "x" | "y";
	groupFieldId: string;
	interval: IntervalDraft;
	measureChoice: string;
	calc: "sum" | "average";
	xFieldId: string;
	yFieldId: string;
	filters: ConditionDraft[];
};

export function emptyInterval(): IntervalDraft {
	return { enabled: false, size: "", unit: "day" };
}

export function emptyDraft(): ChartDraft {
	return {
		title: "",
		span: "half",
		datasetId: "",
		mode: "summary",
		groupAxis: "x",
		groupFieldId: "",
		interval: emptyInterval(),
		measureChoice: "",
		calc: "sum",
		xFieldId: "",
		yFieldId: "",
		filters: [],
	};
}

export function fieldsFor( dataset: ChartDataset | undefined ): readonly ChartField[] {
	return dataset?.fields ?? [];
}

export function fieldTypeOf( dataset: ChartDataset | undefined, fieldId: string ): ChartFieldType | null {
	return fieldsFor( dataset ).find( ( field ) => field.id === fieldId )?.type ?? null;
}

// Fresh selections are required for a new dataset, so everything tied to the
// old one is cleared. Title, width, display and axis orientation stay.
export function changeDataset( draft: ChartDraft, datasetId: string ): ChartDraft {
	return {
		...emptyDraft(),
		title: draft.title,
		span: draft.span,
		mode: draft.mode,
		groupAxis: draft.groupAxis,
		datasetId,
	};
}

export function changeMode( draft: ChartDraft, mode: ChartDraft["mode"] ): ChartDraft {
	return {
		...draft,
		mode,
		groupFieldId: "",
		interval: emptyInterval(),
		measureChoice: "",
		xFieldId: "",
		yFieldId: "",
	};
}

export function changeGroupField( draft: ChartDraft, fieldId: string ): ChartDraft {
	return { ...draft, groupFieldId: fieldId, interval: emptyInterval() };
}

// Swapping moves each field with its role: summary flips which axis holds the
// groups, individual exchanges the two fields.
export function swapAxes( draft: ChartDraft ): ChartDraft {
	return draft.mode === "summary"
		? { ...draft, groupAxis: draft.groupAxis === "x" ? "y" : "x" }
		: { ...draft, xFieldId: draft.yFieldId, yFieldId: draft.xFieldId };
}

export function enableInterval( type: ChartFieldType | null ): IntervalDraft {
	return { enabled: true, size: type === "date" ? "1" : "", unit: "day" };
}

// A whole number of days, weeks or months; or any positive width.
export function intervalSizeValid( size: string, type: ChartFieldType | null ) {
	const value = size.trim() === "" ? NaN : Number( size );
	if ( type === "date" ) {
		return Number.isSafeInteger( value ) && value >= 1 && value <= MAX_DATE_INTERVAL_SIZE;
	}
	return Number.isFinite( value ) && value > 0;
}

// Missing choices stay undefined so the shared validation names what is
// missing.
export function draftToCandidate( draft: ChartDraft, dataset: ChartDataset | undefined ) {
	const filterFields = dataset?.filterFields ?? [];
	const base         = {
		datasetId: draft.datasetId || undefined,
		mode: draft.mode,
		filters: draft.filters.map( ( filter ) => conditionOf( filter, filterFields ) ),
	};
	if ( draft.mode === "individual" ) {
		return { ...base, xFieldId: draft.xFieldId || undefined, yFieldId: draft.yFieldId || undefined };
	}
	const groupType    = fieldTypeOf( dataset, draft.groupFieldId );
	const size         = draft.interval.size.trim() === "" ? NaN : Number( draft.interval.size );
	let interval: { size: number; unit?: DateInterval["unit"] } | undefined;
	if ( draft.interval.enabled && groupType !== "text" ) {
		interval = groupType === "date" ? { size, unit: draft.interval.unit } : { size };
	}
	let measure: unknown;
	if ( draft.measureChoice === COUNT_CHOICE ) {
		measure = { calc: "count" };
	} else if ( draft.measureChoice ) {
		measure = { calc: draft.calc, fieldId: draft.measureChoice };
	}
	return {
		...base,
		groupAxis: draft.groupAxis,
		group: draft.groupFieldId
			? { fieldId: draft.groupFieldId, ...( interval ? { interval } : {} ) }
			: undefined,
		measure,
	};
}

export function draftFromChart(
	chart: ChartSettings,
	generatedTitle: ( config: ChartConfig ) => string
): ChartDraft {
	const { config }       = chart;
	const base: ChartDraft = {
		...emptyDraft(),
		title: chart.title === generatedTitle( config ) ? "" : chart.title,
		span: chart.span,
		datasetId: config.datasetId,
		mode: config.mode,
		filters: config.filters.map( conditionDraft ),
	};
	if ( config.mode === "individual" ) {
		return { ...base, xFieldId: config.xFieldId, yFieldId: config.yFieldId };
	}
	const interval         = config.group.interval;
	return {
		...base,
		groupAxis: config.groupAxis,
		groupFieldId: config.group.fieldId,
		interval: interval
			? { enabled: true, size: String( interval.size ), unit: "unit" in interval ? interval.unit : "day" }
			: emptyInterval(),
		measureChoice: config.measure.calc === "count" ? COUNT_CHOICE : config.measure.fieldId,
		calc: config.measure.calc === "average" ? "average" : "sum",
	};
}
