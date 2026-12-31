import { validFilterDate } from "./preFilters";

export const defaultZone   = "Asia/Kuala_Lumpur";
const formatters           = new Map<string, Intl.DateTimeFormat>();
const maxEpochMilliseconds = 8_640_000_000_000_000;

/** Reads an offset-qualified ISO instant or epoch milliseconds, returning NaN for invalid values. */
export function timestamp( value: unknown, format?: string ) {
	if ( format === "epoch-ms" && typeof value === "string" && /^-?\d+$/.test( value ) ) {
		value = Number( value );
	}
	if ( typeof value === "number" ) {
		return Math.abs( value ) <= maxEpochMilliseconds ? value : NaN;
	}
	if ( typeof value !== "string" ) {
		return NaN;
	}
	if (
		!validFilterDate( value.slice( 0, 10 ) ) ||
		!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test( value )
	) {
		return NaN;
	}
	return Date.parse( value );
}

export function dayInZone( value: unknown, zone: string, format?: string ) {
	if ( validFilterDate( value ) ) {
		return value;
	}
	const date    = new Date( timestamp( value, format ) );
	if ( !Number.isFinite( date.getTime() ) ) {
		return undefined;
	}
	let formatter = formatters.get( zone );
	if ( !formatter ) {
		formatter = new Intl.DateTimeFormat( "en-GB", {
			timeZone: zone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		} );
		formatters.set( zone, formatter );
	}
	const parts   = Object.fromEntries( formatter.formatToParts( date ).map( ( part ) => [ part.type, part.value ] ) );
	return [ parts.year.padStart( 4, "0" ), parts.month, parts.day ].join( "-" );
}

export function dayReader( zone: string ) {
	const days = new Map<string, string | undefined>();
	return ( value: unknown, format?: string ) => {
		if ( typeof value !== "number" && typeof value !== "string" ) {
			return undefined;
		}
		const key = [ format, typeof value, value ].join( ":" );
		if ( !days.has( key ) ) {
			days.set( key, dayInZone( value, zone, format ) );
		}
		return days.get( key );
	};
}
