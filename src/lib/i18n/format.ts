import { locale } from "./messages";

const integers = new Intl.NumberFormat( locale, { maximumFractionDigits: 0 } );
const decimals = new Intl.NumberFormat( locale, { maximumFractionDigits: 8 } );
const utcDay   = new Intl.DateTimeFormat( "en-GB", {
	day: "2-digit",
	month: "short",
	year: "numeric",
	timeZone: "UTC",
} );

export function formatUtcDay( value: string ) {
	return utcDay.format( new Date( value ) );
}

export function formatDatasetNumber( value: number, integer: boolean ) {
	return ( integer ? integers : decimals ).format( value );
}

export function formatTimestamp( value: string | number, options?: Intl.DateTimeFormatOptions ) {
	const date = new Date( value );
	return Number.isFinite( date.getTime() ) ? date.toLocaleString( locale, options ) : "Invalid timestamp";
}
