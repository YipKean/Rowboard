import { MONTH_NAMES } from "./chartBuckets";
import { MISSING_GROUP_KEY, type SummaryGroup } from "./chartCalculations";
import type { ChartFieldType, ChartInterval } from "./chartTypes";

const MS_PER_DAY = 86_400_000;
const ISO_DAY    = /^\d{4}-\d{2}-\d{2}$/;

type Span = {
	first: string;
	last: string;
	unit: "day" | "month";
	// A single bucket reads as its start; a longer one as a range.
	single: boolean;
};

function dayBefore( iso: string ) {
	return new Date( Date.parse( `${ iso }T00:00:00Z` ) - MS_PER_DAY ).toISOString().slice( 0, 10 );
}

function spanOf( group: SummaryGroup, interval: ChartInterval | undefined ): Span | null {
	if ( group.key === MISSING_GROUP_KEY ) {
		return null;
	}
	if ( !interval ) {
		// Exact date values are their own label.
		return ISO_DAY.test( group.label )
			? { first: group.label, last: group.label, unit: "day", single: true }
			: null;
	}
	if ( !( "unit" in interval ) || typeof group.lower !== "string" ) {
		return null;
	}
	return {
		first: group.lower,
		last: dayBefore( String( group.upper ) ),
		unit: interval.unit === "month" ? "month" : "day",
		single: interval.size === 1,
	};
}

function year( iso: string ) {
	return iso.slice( 0, 4 );
}

function dayText( iso: string, withYear: boolean ) {
	const text = `${ Number( iso.slice( 8, 10 ) ) } ${ MONTH_NAMES[ Number( iso.slice( 5, 7 ) ) - 1 ] }`;
	return withYear ? `${ text } ${ year( iso ) }` : text;
}

function monthText( iso: string, withYear: boolean ) {
	const text = MONTH_NAMES[ Number( iso.slice( 5, 7 ) ) - 1 ];
	return withYear ? `${ text } ${ year( iso ) }` : text;
}

function textOf( span: Span, multiYear: boolean ) {
	const part = span.unit === "month" ? monthText : dayText;
	if ( span.single ) {
		return part( span.first, multiYear );
	}
	if ( span.unit === "day" ) {
		return `${ part( span.first, multiYear ) } – ${ part( span.last, multiYear ) }`;
	}
	// A month range inside one year shares its year; across years each end
	// names its own.
	return year( span.first ) === year( span.last )
		? `${ part( span.first, false ) } – ${ part( span.last, multiYear ) }`
		: `${ part( span.first, true ) } – ${ part( span.last, true ) }`;
}

// Short category-axis labels for date buckets: "21 Sep", "21 Sep – 4 Oct",
// "Oct", "Oct – Dec". The year is added only when the buckets cross a
// calendar year. The full label stays in titles, accessible names and the
// records heading; other kinds of group are returned unchanged.
export function compactTickLabels(
	groups: readonly SummaryGroup[],
	grouping: { type: ChartFieldType; interval?: ChartInterval }
): string[] {
	if ( grouping.type !== "date" ) {
		return groups.map( ( group ) => group.label );
	}
	const spans = groups.map( ( group ) => spanOf( group, grouping.interval ) );
	const years = new Set( spans.flatMap( ( span ) => ( span ? [ year( span.first ), year( span.last ) ] : [] ) ) );
	return groups.map( ( group, index ) => {
		const span = spans[ index ];
		return span ? textOf( span, years.size > 1 ) : group.label;
	} );
}
