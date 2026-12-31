import {
	MAX_FILTER_CONDITIONS,
	PreFilterError,
	parsePreFilter,
	type PreFilterCondition,
	type PreFilterField,
} from "@/lib/dashboard/preFilters";
import {
	MAX_DATE_INTERVAL_SIZE,
	type ChartConfigCheck,
	type ChartConfigErrorCode,
	type ChartDataset,
	type ChartField,
	type ChartFieldType,
	type ChartGrouping,
	type ChartInterval,
	type ChartMeasure,
	type DateInterval,
	type IndividualChartConfig,
	type SummaryChartConfig,
} from "./chartTypes";

// Validation of a chart config against the dataset it names. Restoring a
// saved view and the editor draft share this one path.

export type ChartDatasetResolver = ( datasetId: string ) => ChartDataset | undefined;

type Checked<T> = { ok: true; value: T } | { ok: false; error: ChartConfigErrorCode };

const FILTER_ERRORS  = {
	fieldRequired: "filterFieldRequired",
	fieldUnavailable: "filterFieldUnavailable",
	invalidCondition: "filterInvalid",
	invalidFilter: "filterInvalid",
} as const satisfies Record<PreFilterError["code"], ChartConfigErrorCode>;
const INTERVAL_UNITS = [ "day", "week", "month" ];

function isObject( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray( value );
}

function ok<T>( value: T ): Checked<T> {
	return { ok: true, value };
}

function fail( error: ChartConfigErrorCode ): { ok: false; error: ChartConfigErrorCode } {
	return { ok: false, error };
}

function findField( fields: readonly ChartField[], fieldId: unknown ) {
	return fields.find( ( field ) => field.id === fieldId );
}

function checkInterval( value: unknown, type: ChartFieldType ): Checked<ChartInterval> {
	if ( type === "text" ) {
		return fail( "intervalNotAllowed" );
	}
	if ( !isObject( value ) || typeof value.size !== "number" ) {
		return fail( "intervalInvalid" );
	}
	if ( type === "number" ) {
		return Number.isFinite( value.size ) && value.size > 0 && value.unit === undefined
			? ok( { size: value.size } )
			: fail( "intervalInvalid" );
	}
	// The cap keeps every bucket boundary inside the range Date can print.
	if (
		!Number.isSafeInteger( value.size ) ||
		value.size < 1 ||
		value.size > MAX_DATE_INTERVAL_SIZE ||
		!INTERVAL_UNITS.includes( value.unit as string )
	) {
		return fail( "intervalInvalid" );
	}
	return ok( { size: value.size, unit: value.unit as DateInterval["unit"] } );
}

// Without fields only the shape is checked: the interval's own form says
// whether it is a date or a number interval.
function intervalTypeOf( value: unknown ): ChartFieldType {
	return isObject( value ) && value.unit !== undefined ? "date" : "number";
}

function checkGrouping( value: unknown, fields: readonly ChartField[] | undefined ): Checked<ChartGrouping> {
	if ( !isObject( value ) || typeof value.fieldId !== "string" || !value.fieldId ) {
		return fail( "groupFieldRequired" );
	}
	const field    = fields && findField( fields, value.fieldId );
	if ( fields && !field ) {
		return fail( "groupFieldUnavailable" );
	}
	if ( value.interval === undefined ) {
		return ok( { fieldId: value.fieldId } );
	}
	const interval = checkInterval( value.interval, field ? field.type : intervalTypeOf( value.interval ) );
	return interval.ok ? ok( { fieldId: value.fieldId, interval: interval.value } ) : interval;
}

export function checkMeasure( value: unknown, fields?: readonly ChartField[] ): Checked<ChartMeasure> {
	if ( !isObject( value ) ) {
		return fail( "measureRequired" );
	}
	if ( value.calc === "count" ) {
		return value.fieldId === undefined ? ok( { calc: "count" } ) : fail( "measureFieldNotAllowed" );
	}
	if ( value.calc !== "sum" && value.calc !== "average" ) {
		return fail( "measureRequired" );
	}
	if ( typeof value.fieldId !== "string" || !value.fieldId ) {
		return fail( "measureFieldRequired" );
	}
	const field = fields && findField( fields, value.fieldId );
	if ( fields && !field ) {
		return fail( "measureFieldUnavailable" );
	}
	if ( field && field.type !== "number" ) {
		return fail( "measureFieldNotNumeric" );
	}
	return ok( { calc: value.calc, fieldId: value.fieldId } );
}

function checkAxisField(
	value: unknown,
	fields: readonly ChartField[] | undefined,
	required: ChartConfigErrorCode,
	unavailable: ChartConfigErrorCode
): Checked<string> {
	if ( typeof value !== "string" || !value ) {
		return fail( required );
	}
	return !fields || findField( fields, value ) ? ok( value ) : fail( unavailable );
}

export function checkFilters(
	value: unknown,
	filterFields: readonly PreFilterField[] | undefined
): Checked<PreFilterCondition[]> {
	if ( !Array.isArray( value ) ) {
		return fail( "filtersInvalid" );
	}
	if ( value.length === 0 ) {
		return ok( [] );
	}
	if ( value.length > MAX_FILTER_CONDITIONS ) {
		return fail( "tooManyFilters" );
	}
	// Wrapping the conditions in a pre-filter reuses the shared validation.
	try {
		const wrapped = parsePreFilter(
			{ id: "chart", label: "Chart", enabled: true, conditions: value },
			filterFields && [ ...filterFields ]
		);
		return ok( wrapped.conditions );
	} catch ( error ) {
		if ( error instanceof PreFilterError ) {
			return fail( FILTER_ERRORS[ error.code ] );
		}
		throw error;
	}
}

function checkSummary(
	draft: Record<string, unknown>,
	datasetId: string,
	fields: readonly ChartField[] | undefined
): Checked<Omit<SummaryChartConfig, "filters">> {
	const group     = checkGrouping( draft.group, fields );
	if ( !group.ok ) {
		return group;
	}
	const measure   = checkMeasure( draft.measure, fields );
	if ( !measure.ok ) {
		return measure;
	}
	const groupAxis = draft.groupAxis ?? "x";
	if ( groupAxis !== "x" && groupAxis !== "y" ) {
		return fail( "groupAxisInvalid" );
	}
	return ok( { datasetId, mode: "summary", group: group.value, measure: measure.value, groupAxis } );
}

function checkIndividual(
	draft: Record<string, unknown>,
	datasetId: string,
	fields: readonly ChartField[] | undefined
): Checked<Omit<IndividualChartConfig, "filters">> {
	const x = checkAxisField( draft.xFieldId, fields, "xFieldRequired", "xFieldUnavailable" );
	if ( !x.ok ) {
		return x;
	}
	const y = checkAxisField( draft.yFieldId, fields, "yFieldRequired", "yFieldUnavailable" );
	if ( !y.ok ) {
		return y;
	}
	return ok( { datasetId, mode: "individual", xFieldId: x.value, yFieldId: y.value } );
}

function resolveDataset(
	datasetId: unknown,
	source: ChartDataset | ChartDatasetResolver
): ChartDataset | undefined {
	if ( typeof datasetId !== "string" ) {
		return undefined;
	}
	if ( typeof source === "function" ) {
		return source( datasetId );
	}
	return source.id === datasetId ? source : undefined;
}

// One validation path serves the editor draft and strict restore. A passing
// result carries the normalised config, so callers never cast a draft. A
// resolver lets a host with several datasets validate against whichever one
// the config names; a dataset the host cannot resolve is "datasetRequired".
export function checkChartConfig(
	draft: unknown,
	source: ChartDataset | ChartDatasetResolver
): ChartConfigCheck {
	if ( !isObject( draft ) ) {
		return fail( "invalidConfig" );
	}
	const dataset = resolveDataset( draft.datasetId, source );
	if ( !dataset ) {
		return fail( "datasetRequired" );
	}
	return checkAgainst( draft, dataset.id, dataset );
}

// Checks a saved chart's structure without its dataset: enough to tell a
// damaged save from a chart whose dataset or fields have since gone away,
// which the host reports as unavailable at render time.
export function checkChartConfigShape( draft: unknown ): ChartConfigCheck {
	if ( !isObject( draft ) ) {
		return fail( "invalidConfig" );
	}
	if ( typeof draft.datasetId !== "string" || !draft.datasetId ) {
		return fail( "datasetRequired" );
	}
	return checkAgainst( draft, draft.datasetId, undefined );
}

function checkAgainst(
	draft: Record<string, unknown>,
	datasetId: string,
	dataset: ChartDataset | undefined
): ChartConfigCheck {
	if ( draft.mode !== "summary" && draft.mode !== "individual" ) {
		return fail( "modeRequired" );
	}
	const shape   =
		draft.mode === "summary"
			? checkSummary( draft, datasetId, dataset?.fields )
			: checkIndividual( draft, datasetId, dataset?.fields );
	if ( !shape.ok ) {
		return shape;
	}
	const filters = checkFilters( draft.filters, dataset?.filterFields );
	if ( !filters.ok ) {
		return filters;
	}
	return { ok: true, config: { ...shape.value, filters: filters.value } };
}

export function chartConfigError(
	draft: unknown,
	source: ChartDataset | ChartDatasetResolver
): ChartConfigErrorCode | null {
	const checked = checkChartConfig( draft, source );
	return checked.ok ? null : checked.error;
}
