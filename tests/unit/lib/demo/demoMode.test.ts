import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isDemoServer } from "@/lib/demo/demoMode";

const before = process.env.DEMO;
afterEach( () => {
	if ( before === undefined ) {
		delete process.env.DEMO;
	} else {
		process.env.DEMO = before;
	}
} );

test( "is on only when DEMO is the word true", () => {
	delete process.env.DEMO;
	assert.equal( isDemoServer(), false );
	for ( const value of [ "", "false", "1", "yes", "TRUE", "truely" ] ) {
		process.env.DEMO = value;
		assert.equal( isDemoServer(), false, value );
	}
	for ( const value of [ "true", " true " ] ) {
		process.env.DEMO = value;
		assert.equal( isDemoServer(), true, value );
	}
} );
