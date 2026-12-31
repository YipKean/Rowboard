import type { ReadExtent } from "@/lib/dashboard/coverage";
import type { PreFilterCondition, PreFilterField } from "@/lib/dashboard/preFilters";
import type { DatasetMoney } from "@/lib/datasets/contracts";

// Types shared by the calculation, the validation and the chart components.
// Nothing here knows which datasets exist: a consumer builds ChartDataset
// values from its own schema and passes them in.

export type ChartFieldType  = "date" | "text" | "number";
export type ChartField      = {
	id: string;
	label: string;
	type: ChartFieldType;
	// Printed before every number of this field, e.g. a currency.
	prefix?: string;
};
export type ChartDataset    = {
	id: string;
	label: string;
	// Fields a chart can group or plot.
	fields: readonly ChartField[];
	// Fields a chart can filter on. They need not match `fields`: a consumer
	// can filter on more than it plots.
	filterFields: readonly PreFilterField[];
	money?: DatasetMoney;
	newestFirstBy?: string;
};
// Wide enough for the shared pre-filter matcher: booleans and multi-valued
// fields filter, but only strings and numbers ever plot.
export type ChartFieldValue = string | number | boolean | string[] | null;
export type ChartRecord     = { id: string; values: Record<string, ChartFieldValue> };

export type ChartRecordsState  =
	| { status: "loading" }
	| {
			status: "ready";
			records: readonly ChartRecord[];
			// More records exist than were loaded.
			partial?: boolean;
			stale?: boolean;
			extent?: ReadExtent;
			// The records were saved on this device earlier, the newest at this time.
			savedAt?: string;
	  }
	| { status: "unavailable"; reason?: string };
export type ChartRecordsSource = ( datasetId: string ) => ChartRecordsState;

export const MAX_DATE_INTERVAL_SIZE = 1000;
export const MAX_CHART_TITLE_LENGTH = 80;

// Absent interval means exact values. Text fields never have one.
export type DateInterval   = { size: number; unit: "day" | "week" | "month" };
export type NumberInterval = { size: number };
export type ChartInterval  = DateInterval | NumberInterval;
export type ChartGrouping  = { fieldId: string; interval?: ChartInterval };
export type ChartMeasure   = { calc: "count" } | { calc: "sum" | "average"; fieldId: string };

type ChartConfigBase              = {
	datasetId: string;
	// Conditions are ANDed; 0 to 8.
	filters: PreFilterCondition[];
};
// groupAxis "y" draws horizontal bars. Swapping axes flips only this value,
// so the grouping and the calculation each stay with their own field.
export type SummaryChartConfig    = ChartConfigBase & {
	mode: "summary";
	group: ChartGrouping;
	measure: ChartMeasure;
	groupAxis: "x" | "y";
};
export type IndividualChartConfig = ChartConfigBase & {
	mode: "individual";
	xFieldId: string;
	yFieldId: string;
};
export type ChartConfig           = SummaryChartConfig | IndividualChartConfig;
// What the editor saves and a host stores next to its own id.
export type ChartSettings         = { title: string; span: "half" | "full"; config: ChartConfig };

export type ChartConfigErrorCode =
	| "invalidConfig"
	| "datasetRequired"
	| "modeRequired"
	| "groupFieldRequired"
	| "groupFieldUnavailable"
	| "intervalNotAllowed"
	| "intervalInvalid"
	| "measureRequired"
	| "measureFieldRequired"
	| "measureFieldUnavailable"
	| "measureFieldNotNumeric"
	| "measureFieldNotAllowed"
	| "groupAxisInvalid"
	| "xFieldRequired"
	| "xFieldUnavailable"
	| "yFieldRequired"
	| "yFieldUnavailable"
	| "filtersInvalid"
	| "tooManyFilters"
	| "filterFieldRequired"
	| "filterFieldUnavailable"
	| "filterInvalid";
export type ChartConfigCheck     = { ok: true; config: ChartConfig } | { ok: false; error: ChartConfigErrorCode };
