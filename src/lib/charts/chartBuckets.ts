import type { ChartFieldType, ChartInterval, DateInterval, NumberInterval } from "./chartTypes";

// Dates are calendar dates, not instants. All arithmetic runs in UTC on the
// YYYY-MM-DD text, so a viewer's timezone can never move a record between
// buckets. Buckets align to these fixed anchors, never to the matching
// records, so filtering cannot shift a boundary. The week anchor is a Monday.
export const CHART_DATE_ANCHORS = {
	timeZone: "UTC",
	day: "1970-01-01",
	week: "1970-01-05",
	month: "1970-01",
} as const;

export type ChartBound   = string | number;
type Bucket              = { label: string; lower: ChartBound; upper: ChartBound };
export type BucketScheme = {
	indexOf: ( value: string | number ) => bigint;
	describe: ( index: bigint ) => Bucket;
};
type Decimal             = { int: bigint; scale: number };

const MS_PER_DAY         = 86_400_000;
export const MONTH_NAMES = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split( " " );

function dayNumber( date: string ) {
	return Date.parse( `${ date }T00:00:00Z` ) / MS_PER_DAY;
}

function isoDay( day: number ) {
	return new Date( day * MS_PER_DAY ).toISOString().slice( 0, 10 );
}

// Months count from year 0 so a bucket start converts back without a Date.
function monthNumber( date: string ) {
	return Number( date.slice( 0, 4 ) ) * 12 + Number( date.slice( 5, 7 ) ) - 1;
}

const DAY_ANCHOR   = dayNumber( CHART_DATE_ANCHORS.day );
const WEEK_ANCHOR  = dayNumber( CHART_DATE_ANCHORS.week );
const MONTH_ANCHOR = monthNumber( `${ CHART_DATE_ANCHORS.month }-01` );

function monthStart( month: number ) {
	const year   = Math.floor( month / 12 );
	const number = String( month - year * 12 + 1 ).padStart( 2, "0" );
	return `${ String( year ).padStart( 4, "0" ) }-${ number }-01`;
}

function monthName( month: number ) {
	return MONTH_NAMES[ month - Math.floor( month / 12 ) * 12 ];
}

function monthSpanLabel( first: number, last: number ) {
	const startYear = Math.floor( first / 12 );
	const endYear   = Math.floor( last / 12 );
	if ( first === last ) {
		return `${ monthName( first ) } ${ startYear }`;
	}
	return startYear === endYear
		? `${ monthName( first ) } – ${ monthName( last ) } ${ endYear }`
		: `${ monthName( first ) } ${ startYear } – ${ monthName( last ) } ${ endYear }`;
}

function daySpanScheme( anchor: number, size: number, unitDays: number, weeks: boolean ): BucketScheme {
	const spanDays = size * unitDays;
	return {
		indexOf: ( value ) => BigInt( Math.floor( ( dayNumber( String( value ) ) - anchor ) / spanDays ) ),
		describe: ( index ) => {
			const start = anchor + Number( index ) * spanDays;
			const first = isoDay( start );
			const last  = isoDay( start + spanDays - 1 );
			let label   = `${ first } – ${ last }`;
			if ( size === 1 ) {
				label = weeks ? `Week of ${ first }` : first;
			}
			return { label, lower: first, upper: isoDay( start + spanDays ) };
		},
	};
}

function monthScheme( size: number ): BucketScheme {
	return {
		indexOf: ( value ) => BigInt( Math.floor( ( monthNumber( String( value ) ) - MONTH_ANCHOR ) / size ) ),
		describe: ( index ) => {
			const first = MONTH_ANCHOR + Number( index ) * size;
			return {
				label: monthSpanLabel( first, first + size - 1 ),
				lower: monthStart( first ),
				upper: monthStart( first + size ),
			};
		},
	};
}

function dateScheme( { size, unit }: DateInterval ): BucketScheme {
	if ( unit === "month" ) {
		return monthScheme( size );
	}
	return unit === "week"
		? daySpanScheme( WEEK_ANCHOR, size, 7, true )
		: daySpanScheme( DAY_ANCHOR, size, 1, false );
}

// Exact decimal digits of the shortest text a number prints as, so 0.3 is
// 3 / 10 and not the nearest binary fraction. Bucket edges stay exact.
function decimalOf( value: number ): Decimal {
	const [ mantissa, exponent ]   = value.toExponential().split( "e" );
	const [ whole, fraction = "" ] = mantissa.split( "." );
	const shift                    = Number( exponent ) - fraction.length;
	const int                      = BigInt( whole + fraction );
	return shift >= 0 ? { int: int * 10n ** BigInt( shift ), scale: 0 } : { int, scale: -shift };
}

function floorDivide( value: number, width: Decimal ): bigint {
	const decimal     = decimalOf( value );
	const scale       = Math.max( decimal.scale, width.scale );
	const scaledValue = decimal.int * 10n ** BigInt( scale - decimal.scale );
	const scaledWidth = width.int * 10n ** BigInt( scale - width.scale );
	const quotient    = scaledValue / scaledWidth;
	// BigInt division truncates toward zero; buckets floor.
	return scaledValue % scaledWidth < 0n ? quotient - 1n : quotient;
}

function formatDecimal( int: bigint, scale: number ) {
	const digits   = ( int < 0n ? -int : int ).toString().padStart( scale + 1, "0" );
	const whole    = digits.slice( 0, digits.length - scale );
	const fraction = scale > 0 ? `.${ digits.slice( digits.length - scale ) }` : "";
	return `${ int < 0n ? "−" : "" }${ whole }${ fraction }`;
}

function numberScheme( { size }: NumberInterval ): BucketScheme {
	const width = decimalOf( size );
	return {
		indexOf: ( value ) => floorDivide( Number( value ), width ),
		describe: ( index ) => {
			const lower = index * width.int;
			const upper = ( index + 1n ) * width.int;
			const edge  = ( int: bigint ) => formatDecimal( int, width.scale );
			return {
				label: `[${ edge( lower ) }, ${ edge( upper ) })`,
				lower: Number( `${ lower }e-${ width.scale }` ),
				upper: Number( `${ upper }e-${ width.scale }` ),
			};
		},
	};
}

export function intervalScheme( interval: ChartInterval, type: ChartFieldType ) {
	return type === "date" ? dateScheme( interval as DateInterval ) : numberScheme( interval as NumberInterval );
}
