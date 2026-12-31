import { decimalOf, formatDecimal, type DecimalText } from "@/lib/decimal";
import { currencyFractionDigits } from "@/lib/i18n/format";
import { planPeriods } from "@/lib/dashboard/periods";
import { filterChartRecords, measureRecords } from "@/lib/charts/chartCalculations";
import { checkFilters, checkMeasure } from "@/lib/charts/chartConfig";
import type { ChartDataset, ChartRecord, ChartMeasure } from "@/lib/charts/chartTypes";
import type { PreFilterCondition } from "@/lib/dashboard/preFilters";

export type SummaryCard = {
	id: string;
	name: string;
	datasetId: string;
	measure: ChartMeasure;
	money?: "out" | "in" | "net";
	filters: PreFilterCondition[];
};

export type SummaryCardCheck = { ok: true; card: SummaryCard } | { ok: false; error: string };

export type SummaryCardReviewField = { id: string; type: string; parseFrom?: string };

const supportedCurrencies = Intl.supportedValuesOf?.( "currency" );
const currencyCodes       = supportedCurrencies && new Set( supportedCurrencies );
const currencyNames       =
	!currencyCodes && typeof Intl.DisplayNames === "function"
		? new Intl.DisplayNames( "en", { type: "currency", fallback: "none" } )
		: undefined;

export type SummaryCardResult = {
	count: number;
	usableCount: number;
	value: number | DecimalText | null;
	currency?: string;
	otherCurrencies: { currency: string; value: DecimalText; count: number }[];
	missingAmountCount: number;
	unknownDirectionCount: number;
	missingCurrencyCount: number;
	unknownCurrencyCount: number;
};

function object( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray( value );
}

function fail( error: string ): SummaryCardCheck {
	return { ok: false, error };
}

export function checkSummaryCardShape( raw: unknown ): SummaryCardCheck {
	if (
		!object( raw ) ||
		typeof raw.id !== "string" ||
		!raw.id.trim() ||
		typeof raw.name !== "string" ||
		!raw.name.trim() ||
		raw.name.trim().length > 40 ||
		typeof raw.datasetId !== "string" ||
		!raw.datasetId.trim() ||
		!Array.isArray( raw.filters )
	) {
		return fail( "invalid-card" );
	}
	const measure = checkMeasure( raw.measure );
	if ( !measure.ok ) {
		return fail( measure.error );
	}
	if (
		( raw.money !== undefined && raw.money !== "out" && raw.money !== "in" && raw.money !== "net" ) ||
		( raw.money !== undefined && measure.value.calc === "count" )
	) {
		return fail( "invalid-money-mode" );
	}
	const filters = checkFilters( raw.filters, undefined );
	if ( !filters.ok ) {
		return fail( filters.error );
	}
	return {
		ok: true,
		card: {
			id: raw.id.trim(),
			name: raw.name.trim(),
			datasetId: raw.datasetId.trim(),
			measure: measure.value,
			...( raw.money === undefined ? {} : { money: raw.money } ),
			filters: filters.value,
		},
	};
}

export function moneyEligibleFieldIds(
	dataset: ChartDataset,
	reviewFields: readonly SummaryCardReviewField[] = []
): string[] {
	const amountIds = new Set( dataset.money?.amountFieldIds ?? [] );
	const eligible  = dataset.fields
		.filter( ( field ) => field.type === "number" && amountIds.has( field.id ) )
		.map( ( field ) => field.id );
	for ( const field of reviewFields ) {
		if ( field.type === "number" && field.parseFrom && amountIds.has( field.parseFrom ) ) {
			eligible.push( field.id );
		}
	}
	return eligible;
}

export function checkSummaryCard(
	raw: unknown,
	dataset: ChartDataset,
	reviewFields: readonly SummaryCardReviewField[] = []
): SummaryCardCheck {
	const shape      = checkSummaryCardShape( raw );
	if ( !shape.ok ) {
		return shape;
	}
	if ( shape.card.datasetId !== dataset.id ) {
		return fail( "dataset-unavailable" );
	}
	const fields     = [
		...dataset.fields,
		...reviewFields
			.filter(
				( field ) => field.type === "number" && !dataset.fields.some( ( item ) => item.id === field.id )
			)
			.map( ( field ) => ( { id: field.id, label: field.id, type: "number" as const } ) ),
	];
	const measure    = checkMeasure( shape.card.measure, fields );
	if ( !measure.ok ) {
		return fail( measure.error );
	}
	const filters    = checkFilters( shape.card.filters, dataset.filterFields );
	if ( !filters.ok ) {
		return fail( filters.error );
	}
	const fieldId    = measure.value.calc === "count" ? undefined : measure.value.fieldId;
	const referenced = new Set( [ fieldId, ...filters.value.map( ( filter ) => filter.fieldId ) ] );
	if (
		reviewFields.some(
			( field ) =>
				referenced.has( field.id ) &&
				field.parseFrom &&
				!dataset.fields.some( ( source ) => source.id === field.parseFrom )
		)
	) {
		return fail( "source-unavailable" );
	}
	const eligible   = !!fieldId && moneyEligibleFieldIds( dataset, reviewFields ).includes( fieldId );
	if ( eligible !== !!shape.card.money ) {
		return fail( eligible ? "money-mode-required" : "money-field-unavailable" );
	}
	return { ok: true, card: { ...shape.card, measure: measure.value, filters: filters.value } };
}

function isCurrency( value: unknown ): value is string {
	return (
		typeof value === "string" &&
		/^[A-Z]{3}$/.test( value ) &&
		value !== "XXX" &&
		value !== "XTS" &&
		( currencyCodes?.has( value ) ?? !!currencyNames?.of( value ) )
	);
}

function _measureMoney( amounts: readonly number[], calc: "sum" | "average", currency: string ): DecimalText {
	const digits    = currencyFractionDigits( currency );
	let scale       = digits;
	let total       = 0n;
	for ( const amount of amounts ) {
		const decimal = decimalOf( amount );
		if ( decimal.scale > scale ) {
			total *= 10n ** BigInt( decimal.scale - scale );
			scale  = decimal.scale;
		}
		total        += decimal.int * 10n ** BigInt( scale - decimal.scale );
	}
	const count     = calc === "average" ? BigInt( amounts.length ) : 1n;
	const divisor   = count * 10n ** BigInt( scale - digits );
	const magnitude = total < 0n ? -total : total;
	// Divide and round together so ties expand equally for both signs.
	const rounded   = ( magnitude + divisor / 2n ) / divisor;
	return formatDecimal( total < 0n ? -rounded : rounded, digits );
}

export function calculateSummaryCard(
	records: readonly ChartRecord[],
	card: SummaryCard,
	dataset: ChartDataset,
	today = ""
): SummaryCardResult {
	const matching                        = filterChartRecords( records, card.filters, planPeriods( card.filters, today ) );
	if ( !card.money ) {
		const measure = measureRecords( matching, card.measure );
		return {
			...measure,
			otherCurrencies: [],
			missingAmountCount: card.measure.calc === "count" ? 0 : measure.count - measure.usableCount,
			unknownDirectionCount: 0,
			missingCurrencyCount: 0,
			unknownCurrencyCount: 0,
		};
	}
	const metadata                        = dataset.money;
	if ( !metadata || card.measure.calc === "count" ) {
		return {
			count: matching.length,
			usableCount: 0,
			value: null,
			otherCurrencies: [],
			missingAmountCount: matching.length,
			unknownDirectionCount: 0,
			missingCurrencyCount: 0,
			unknownCurrencyCount: 0,
		};
	}
	const { calc, fieldId }               = card.measure;
	const groups                          = new Map<string, number[]>();
	let missingAmountCount                = 0;
	let unknownDirectionCount             = 0;
	let missingCurrencyCount              = 0;
	let unknownCurrencyCount              = 0;
	for ( const { values } of matching ) {
		const direction = values[ metadata.direction.fieldId ];
		if ( direction !== metadata.direction.out && direction !== metadata.direction.in ) {
			unknownDirectionCount++;
			continue;
		}
		if ( card.money !== "net" && direction !== metadata.direction[ card.money ] ) {
			continue;
		}
		const amount    = values[ fieldId ];
		if ( typeof amount !== "number" || !Number.isFinite( amount ) ) {
			missingAmountCount++;
			continue;
		}
		const currency  = values[ metadata.currencyFieldId ];
		if ( currency === null || currency === undefined || currency === "" ) {
			missingCurrencyCount++;
			continue;
		}
		if ( !isCurrency( currency ) ) {
			unknownCurrencyCount++;
			continue;
		}
		const sign      = card.money === "net" && direction === metadata.direction.out ? -1 : 1;
		const group     = groups.get( currency ) ?? [];
		group.push( sign * Math.abs( amount ) );
		groups.set( currency, group );
	}
	const [ chosen, ...others ]           = [ ...groups ].sort(
		( [ a, left ], [ b, right ] ) => right.length - left.length || a.localeCompare( b )
	);
	const empty                           =
		!chosen &&
		!( missingAmountCount || unknownDirectionCount || missingCurrencyCount || unknownCurrencyCount );
	const known                           = empty
		? new Set( records.map( ( record ) => record.values[ metadata.currencyFieldId ] ).filter( isCurrency ) )
		: null;
	const currency                        = chosen?.[ 0 ] ?? ( known?.size === 1 ? [ ...known ][ 0 ] : undefined );
	let value: SummaryCardResult["value"] = null;
	if ( chosen ) {
		value = _measureMoney( chosen[ 1 ], calc, chosen[ 0 ] );
	} else if ( empty && calc === "sum" ) {
		value = 0;
	}
	return {
		count: matching.length,
		usableCount: chosen?.[ 1 ].length ?? 0,
		value,
		...( currency && { currency } ),
		otherCurrencies: others.map( ( [ code, group ] ) => ( {
			currency: code,
			count: group.length,
			value: _measureMoney( group, calc, code ),
		} ) ),
		missingAmountCount,
		unknownDirectionCount,
		missingCurrencyCount,
		unknownCurrencyCount,
	};
}
