import assert from "node:assert/strict";
import test from "node:test";
import { pagerItems } from "@/components/ui/pager/pagerItems";

test( "pager lists every page that fits and hides the rest behind gaps", () => {
	assert.deepEqual( pagerItems( 3, 12, 12 ), [ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 ] );
	assert.deepEqual( pagerItems( 1, 12, 7 ), [ 1, 2, 3, 4, 5, "gap", 12 ] );
	assert.deepEqual( pagerItems( 5, 12, 7 ), [ 1, "gap", 4, 5, 6, "gap", 12 ] );
	assert.deepEqual( pagerItems( 9, 12, 7 ), [ 1, "gap", 8, 9, 10, 11, 12 ] );
	// Fewer than seven slots still shows seven.
	assert.deepEqual( pagerItems( 1, 12, 3 ), [ 1, 2, 3, 4, 5, "gap", 12 ] );
	// An even run leans forward.
	assert.deepEqual( pagerItems( 50, 116, 10 ), [ 1, "gap", 48, 49, 50, 51, 52, 53, "gap", 116 ] );

	// Every page from 1 to N keeps the slot count, lists the current page and
	// never hides a single page behind a gap.
	for ( const slots of [ 7, 8, 11, 16 ] ) {
		for ( let current = 1; current <= 116; current += 1 ) {
			const items = pagerItems( current, 116, slots );
			assert.equal( items.length, slots );
			assert.ok( items.includes( current ) );
			assert.equal( items[ 0 ], 1 );
			assert.equal( items.at( -1 ), 116 );
			items.forEach( ( item, index ) => {
				if ( item !== "gap" ) {
					return;
				}
				const before = items[ index - 1 ] as number;
				const after  = items[ index + 1 ] as number;
				assert.ok( after - before > 2, `${ slots }/${ current }` );
			} );
		}
	}
} );
