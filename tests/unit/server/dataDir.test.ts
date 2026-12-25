import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { resolveDataDir } from "@/server/dataDir.mjs";

test( "the data folder is DATA_DIR, the default folder, or off", () => {
	assert.equal( resolveDataDir( " /srv/data ", "/app" ), "/srv/data" );
	assert.equal( resolveDataDir( undefined, "/app" ), path.join( "/app", "data" ) );
	assert.equal( resolveDataDir( "  ", "/app" ), path.join( "/app", "data" ) );
	assert.equal( resolveDataDir( "off", "/app" ), null );
} );
