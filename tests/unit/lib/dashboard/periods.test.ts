import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePeriod, planPeriods, shiftDay } from "@/lib/dashboard/periods";
import { coverageFor } from "@/lib/dashboard/coverage";
import { conditionOf, newCondition } from "@/lib/dashboard/filterDraft";
import { validateCondition, matchesConditions } from "@/lib/dashboard/preFilters";

const today = "2026-12-29";
const field = { id: "seen", label: "Seen", type: "date" as const };
const rule  = { fieldId: "seen", operator: "pastDays" as const, value: 30 };
test( "past days include today, use calendar boundaries and ignore stale month input", () => {
	const draft = newCondition( field, true );
	assert.equal( newCondition( field ).operator, "after" );
	assert.deepEqual( conditionOf( draft, [ field ] ), rule );
	assert.deepEqual( conditionOf( { ...draft, operator: "lastMonth" }, [ field ] ), {
		fieldId: "seen",
		operator: "lastMonth",
	} );
	for ( const value of [ 0, 3651, 1.5, NaN, "7", true ] ) {
		assert.throws( () => validateCondition( { ...rule, value }, [ field ] ) );
	}
	for ( const value of [ 1, 3650 ] ) {
		assert.equal( validateCondition( { ...rule, value }, [ field ] ).operator, "pastDays" );
	}
	assert.throws( () => validateCondition( rule, [ { ...field, type: "text" } ] ) );
	assert.deepEqual( resolvePeriod( rule, today ), { start: "2026-11-30", end: "2026-12-30" } );
	assert.deepEqual( resolvePeriod( { ...rule, value: 1 }, today ), { start: today, end: "2026-12-30" } );
	const plan  = planPeriods( [ rule ], today );
	for ( const day of [ "2026-11-30", today ] ) {
		assert.ok( matchesConditions( [ rule ], () => day, plan ) );
	}
	for ( const day of [ "2026-11-29", "2026-12-30", "invalid" ] ) {
		assert.ok( !matchesConditions( [ rule ], () => day, plan ) );
	}
	for ( const operator of [ "before", "after" ] as const ) {
		assert.ok( !matchesConditions( [ { fieldId: "seen", operator, value: today } ], () => today ) );
	}
} );
test( "months handle January rollover and leap years", () => {
	assert.deepEqual( resolvePeriod( { operator: "lastMonth" }, "2026-01-20" ), {
		start: "2025-12-01",
		end: "2026-01-01",
	} );
	for ( const [ year, last ] of [
		[ "2024", "29" ],
		[ "2025", "28" ],
	] ) {
		const range = resolvePeriod( { operator: "thisMonth" }, year + "-02-11" );
		assert.deepEqual( range, resolvePeriod( { operator: "lastMonth" }, year + "-03-01" ) );
		assert.equal( shiftDay( range.end, -1 ), year + "-02-" + last );
	}
} );
test( "extent precedes filtering, trusts no unordered dates and keeps saved reads partial", () => {
	const plan     = planPeriods( [ { fieldId: "seen", operator: "lastMonth" } ], today );
	const read     = { sourcePartial: true, cursor: null, stop: "end" as const };
	const records  = [ today, "2026-12-27" ];
	const coverage = coverageFor( read, records, plan, { fields: [ field ] }, ( x ) => x );
	assert.equal( coverage.oldest, "2026-12-27" );
	assert.equal( coverage.loaded, 2 );
	assert.ok( coverage.incomplete && coverage.notReached );
	for ( const data of [ [ ...records, "invalid" ], [ ...records, today ], [] ] ) {
		const result = coverageFor( read, data, plan, { fields: [ field ] }, ( x ) => x );
		assert.equal( result.oldest, undefined );
		assert.equal( result.notReached, false );
	}
	const complete = coverageFor(
		{ ...read, sourcePartial: false },
		records,
		plan,
		{ fields: [ field ] },
		( x ) => x
	);
	assert.ok( !complete.incomplete && !complete.notReached );
} );

test( "coverage honors the exclusive period end even when another field is unordered", () => {
	const posted       = { id: "posted", label: "Posted", type: "date" as const };
	const plan         = planPeriods(
		[
			{ fieldId: "seen", operator: "thisMonth" },
			{ fieldId: "posted", operator: "thisMonth" },
			{ fieldId: "posted", operator: "lastMonth" },
		],
		today
	);
	const read         = { sourcePartial: false, cursor: "next", stop: "page" as const };
	function coverage( oldestPosted: string ) {
		return coverageFor(
			read,
			[
				{ seen: "2026-12-26", posted: "2026-12-05" },
				{ seen: "2026-12-27", posted: oldestPosted },
			],
			plan,
			{ fields: [ field, posted ] },
			( record, id ) => ( id === "posted" ? record.posted : record.seen )
		);
	}
	const beforePeriod = coverage( "2026-12-01" );
	assert.equal( beforePeriod.oldest, "2026-12-01" );
	assert.equal( beforePeriod.oldestFieldLabel, "Posted" );
	assert.equal( beforePeriod.notReached, true );
	const inPeriod     = coverage( "2026-11-30" );
	assert.equal( inPeriod.oldest, "2026-11-30" );
	assert.equal( inPeriod.notReached, false );
} );
