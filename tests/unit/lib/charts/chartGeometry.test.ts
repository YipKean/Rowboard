import assert from "node:assert/strict";
import { test } from "node:test";
import { barPath, niceScale, textWidth, wrapLabel } from "@/lib/charts/chartGeometry";

test( "bar scales keep a zero baseline and land on round ticks", () => {
	assert.deepEqual( niceScale( 0, 204.2, true ), { min: 0, max: 250, ticks: [ 0, 50, 100, 150, 200, 250 ] } );
	assert.deepEqual( niceScale( 5, 5, true ).ticks[ 0 ], 0 );
	assert.deepEqual( niceScale( 0, 0, true ).ticks, [ 0, 0.25, 0.5, 0.75, 1 ] );
	const negative  = niceScale( -30, 80, true );
	assert.ok( negative.min <= -30 && negative.max >= 80 );
	assert.ok( negative.ticks.includes( 0 ) );
	const fractions = niceScale( 0, 0.6, true );
	assert.deepEqual( fractions.ticks, [ 0, 0.2, 0.4, 0.6 ].map( Number ) );
} );

test( "a short tick budget never stretches the domain far past the data", () => {
	for ( const count of [ 2, 3, 4, 5, 6 ] ) {
		const scale = niceScale( 0, 204.2, true, count );
		assert.ok( scale.min <= 0 && scale.max >= 204.2, `covers (${ count })` );
		assert.ok( scale.max <= 1.5 * 204.2, `max ${ scale.max } (${ count })` );
		assert.ok( scale.ticks.length <= count + 1, `ticks (${ count })` );
	}
	assert.deepEqual( niceScale( 0, 204.2, true, 2 ).ticks, [ 0, 250 ] );
	// 2.5 steps stay exact instead of rounding to a neighbouring tenth.
	assert.deepEqual( niceScale( 0, 7.4, true, 4 ).ticks, [ 0, 2.5, 5, 7.5 ] );
} );

test( "point scales may start away from zero and survive a single value", () => {
	const scale  = niceScale( 28.7, 33.4, false );
	assert.ok( scale.min <= 28.7 && scale.max >= 33.4 && scale.min > 0 );
	const single = niceScale( 7, 7, false );
	assert.ok( single.min < 7 && single.max > 7 );
} );

test( "labels wrap between words and only split a word that cannot fit", () => {
	assert.deepEqual( wrapLabel( "Week of 2026-10-12", 10 ), [ "Week of", "2026-10-12" ] );
	assert.deepEqual( wrapLabel( "Food", 10 ), [ "Food" ] );
	assert.deepEqual( wrapLabel( "Entertainment", 6 ), [ "Entert", "ainmen", "t" ] );
	assert.deepEqual( wrapLabel( "", 8 ), [ "" ] );
	assert.ok( wrapLabel( "a very long category name", 8 ).every( ( line ) => line.length <= 8 ) );
} );

test( "a truncated label cuts only a word that cannot fit and keeps the rest", () => {
	assert.deepEqual( wrapLabel( "Entertainment", 8, "truncate" ), [ "Enterta…" ] );
	assert.deepEqual( wrapLabel( "Week of 2026-10-12", 10, "truncate" ), [ "Week of", "2026-10-12" ] );
	assert.deepEqual( wrapLabel( "Petrol Jalan Gasing", 7, "truncate" ), [ "Petrol", "Jalan", "Gasing" ] );
	assert.ok(
		wrapLabel( "Supercalifragilistic expialidocious", 6, "truncate" ).every( ( line ) => line.length <= 6 )
	);
} );

test( "a bar is rounded at the value end only", () => {
	assert.match( barPath( 0, 0, 20, 50, "top" ), /^M0 50V4Q0 0 4 0/ );
	assert.match( barPath( 0, 0, 20, 50, "right" ), /^M0 0H16Q20 0 20 4/ );
	// A bar shorter than its radius shrinks the corner instead of folding over.
	assert.match( barPath( 0, 0, 20, 3, "top" ), /^M0 3V1\.5Q0 0 1\.5 0/ );
	assert.equal( textWidth( "RM 204.20" ), Math.ceil( 9 * 12 * 0.55 ) );
} );
