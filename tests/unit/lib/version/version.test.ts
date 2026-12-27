import assert from "node:assert/strict";
import { test } from "node:test";
import { isNewerVersion, releaseVersion } from "@/lib/version/version";

test( "only canonical stable tags produce a version", () => {
	assert.equal( releaseVersion( "v0.10.0" ), "0.10.0" );
	assert.equal( releaseVersion( "v9007199254740991.0.0" ), "9007199254740991.0.0" );
	for ( const tag of [
		"1.2.3",
		"V1.2.3",
		"archive/v1.2.3",
		"v1.2",
		"v1.02.3",
		"v01.2.3",
		"v1.2.03",
		"v1.2.3-beta",
		"v1.2.3+build",
		"v1.2.3\n",
		"v9007199254740992.0.0",
		null,
	] ) {
		assert.equal( releaseVersion( tag ), null, String( tag ) );
	}
} );

test( "compares canonical triples in numeric order and suppresses unknown builds", () => {
	assert.equal( isNewerVersion( "1.10.0", "1.9.9" ), true );
	assert.equal( isNewerVersion( "2.0.0", "1.99.99" ), true );
	assert.equal( isNewerVersion( "1.0.1", "1.0.0" ), true );
	assert.equal( isNewerVersion( "1.1.0", "1.1.0" ), false );
	assert.equal( isNewerVersion( "1.1.0", "1.2.0" ), false );
	assert.equal( isNewerVersion( "1.2.0", "" ), false );
	assert.equal( isNewerVersion( "1.2.0", "v1.1.0" ), false );
	assert.equal( isNewerVersion( "1.2.0", "1.01.0" ), false );
	assert.equal( isNewerVersion( "1.2.0-beta", "1.1.0" ), false );
} );
