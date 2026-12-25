import assert from "node:assert/strict";
import { test } from "node:test";
import { isAppPage } from "@/features/notifications/contracts";
test( "contracts reject malformed upstream data", () => {
	assert.ok( isAppPage( { items: [ { appName: "", packageName: "test" } ] } ) );
	assert.equal( isAppPage( { items: [ null ] } ), false );
} );
