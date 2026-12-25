import assert from "node:assert/strict";
import { test } from "node:test";
import { accountProblem, parseAccounts } from "@/lib/session/accounts";

test( "a refused account request maps to what the page should say", () => {
	assert.equal( accountProblem( 401, { code: "missing" } ), "signedOut" );
	assert.equal( accountProblem( 403, null ), "forbidden" );
	assert.equal( accountProblem( 409, { code: "taken" } ), "taken" );
	assert.equal( accountProblem( 400, { code: "password" } ), "password" );
	assert.equal( accountProblem( 404, { code: "missing" } ), "missing" );
	// Storage off answers 404 without a code.
	assert.equal( accountProblem( 404, { error: "Server storage is off." } ), "off" );
	assert.equal( accountProblem( 400, { code: "toString" } ), "failed" );
	assert.equal( accountProblem( 500, null ), "failed" );
	assert.equal( accountProblem( 413, "text" ), "failed" );
} );

test( "parseAccounts accepts only a list of well-formed accounts", () => {
	const account = { username: "editor2", role: "editor", createdAt: "2026-12-09T00:00:00.000Z" };
	assert.deepEqual( parseAccounts( { accounts: [ account ] } ), [ account ] );
	assert.deepEqual( parseAccounts( { accounts: [] } ), [] );
	assert.equal( parseAccounts( { accounts: [ { ...account, role: "admin" } ] } ), null );
	assert.equal( parseAccounts( { accounts: [ { ...account, username: 5 } ] } ), null );
	assert.equal( parseAccounts( { accounts: [ { role: "viewer", username: "a" } ] } ), null );
	assert.equal( parseAccounts( { accounts: [ null ] } ), null );
	assert.equal( parseAccounts( { accounts: "x" } ), null );
	assert.equal( parseAccounts( null ), null );
} );
