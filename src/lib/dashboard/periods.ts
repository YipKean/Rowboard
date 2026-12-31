import type { PreFilterCondition } from "./preFilters";

export type PeriodRule = { operator: "pastDays"; value: number } | { operator: "thisMonth" | "lastMonth" };
export type Period     = { start: string; end: string };
export function validDays( n: unknown ): n is number {
	return typeof n === "number" && Number.isInteger( n ) && n >= 1 && n <= 3650;
}
export function shiftDay( day: string, days: number, months = 0 ) {
	const date = new Date( day + "T00:00:00Z" );
	date.setUTCMonth( date.getUTCMonth() + months );
	date.setUTCDate( date.getUTCDate() + days );
	return date.toISOString().slice( 0, 10 );
}
export function resolvePeriod( rule: PeriodRule, today: string ): Period {
	if ( rule.operator === "pastDays" ) {
		if ( !validDays( rule.value ) ) {
			throw new RangeError( "Invalid number of days" );
		}
		return { start: shiftDay( today, 1 - rule.value ), end: shiftDay( today, 1 ) };
	}
	const first = today.slice( 0, 7 ) + "-01";
	return rule.operator === "thisMonth"
		? { start: first, end: shiftDay( first, 0, 1 ) }
		: { start: shiftDay( first, 0, -1 ), end: first };
}

export function planPeriods( conditions: readonly PreFilterCondition[], today: string ) {
	const periods = new Map<PreFilterCondition, Period>();
	if ( !today ) {
		return periods;
	}
	for ( const rule of conditions ) {
		if ( rule.operator === "pastDays" || rule.operator === "lastMonth" || rule.operator === "thisMonth" ) {
			periods.set( rule, resolvePeriod( rule, today ) );
		}
	}
	return periods;
}
