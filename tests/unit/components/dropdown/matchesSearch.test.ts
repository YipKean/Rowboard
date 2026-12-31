import assert from "node:assert/strict";
import test from "node:test";
import { matchesSearch } from "@/components/dropdown/matchesSearch";

test( "search matches every typed word anywhere, ignoring case and separators", () => {
	for ( const query of [ "", "kuala", "asia kuala", "LUMPUR asia", "kuala_lum", "asia/kuala-lumpur" ] ) {
		assert.ok( matchesSearch( "Asia/Kuala_Lumpur", query ), query );
	}
	assert.ok( matchesSearch( "America/Port-au-Prince", "port au prince" ) );
	assert.ok( !matchesSearch( "Asia/Kuala Lumpur", "kuala tokyo" ) );
} );
