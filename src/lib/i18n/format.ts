import type { FieldFormat } from "@/lib/datasets/contracts";
import type { DecimalText } from "@/lib/decimal";
import { locale } from "./messages";

const integers = new Intl.NumberFormat( locale, { maximumFractionDigits: 0 } );
const decimals = new Intl.NumberFormat( locale, { maximumFractionDigits: 8 } );
const amounts  = new Intl.NumberFormat( locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 } );
const utcDay   = new Intl.DateTimeFormat( "en-GB", {
	day: "2-digit",
	month: "short",
	year: "numeric",
	timeZone: "UTC",
} );

export function formatUtcDay( value: string ) {
	return utcDay.format( new Date( value ) );
}

export function formatDatasetNumber( value: number, format?: FieldFormat ) {
	if ( format === "integer" ) {
		return integers.format( value );
	}
	return ( format === "money" ? amounts : decimals ).format( value );
}

function _currencyFormatter( currency: string ) {
	return new Intl.NumberFormat( "en-MY", { style: "currency", currency, signDisplay: "negative" } );
}

/** Returns the same fraction digits used to display the currency. */
export function currencyFractionDigits( currency: string ) {
	return _currencyFormatter( currency ).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Formats a number or exact decimal text using the currency's own precision. */
export function formatCurrency( value: number | DecimalText, currency: string ) {
	return _currencyFormatter( currency ).format( value );
}

export function formatTimestamp( value: string | number, timeZone: string ) {
	const date = new Date( value );
	return Number.isFinite( date.getTime() ) ? date.toLocaleString( locale, { timeZone } ) : "Invalid timestamp";
}
