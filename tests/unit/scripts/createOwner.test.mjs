import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath( new URL( "../../../scripts/createOwner.mjs", import.meta.url ) );

function run( dataDir, input, ...args ) {
	const result = spawnSync( process.execPath, [ script, ...args ], {
		input,
		encoding: "utf8",
		env: { ...process.env, DATA_DIR: dataDir },
	} );
	return { code: result.status, out: result.stdout + result.stderr };
}

test( "createOwner.mjs creates, refuses a second owner, resets and refuses DATA_DIR=off", async ( context ) => {
	const dir = await mkdtemp( path.join( tmpdir(), "create-owner-" ) );
	context.after( () => rm( dir, { recursive: true, force: true } ) );

	const created = run( dir, "Owner1\npassword1234\n" );
	assert.equal( created.code, 0, created.out );
	assert.match( created.out, /Created owner owner1/ );
	assert.doesNotMatch( created.out, /password1234|scrypt/ );

	const second = run( dir, "owner2\npassword1234\n" );
	assert.equal( second.code, 1 );
	assert.match( second.out, /owner already exists/i );

	const weak = run( dir, "owner1\nshort\n", "--reset" );
	assert.equal( weak.code, 1 );
	assert.match( weak.out, /password must be/i );

	const unknown = run( dir, "nobody\npassword5678\n", "--reset" );
	assert.equal( unknown.code, 1 );

	const reset = run( dir, "owner1\npassword5678\n", "--reset" );
	assert.equal( reset.code, 0, reset.out );
	assert.match( reset.out, /Password reset for owner owner1/ );
	assert.doesNotMatch( reset.out, /password5678|scrypt/ );

	const off = run( "off", "owner1\npassword1234\n" );
	assert.equal( off.code, 1 );
	assert.match( off.out, /DATA_DIR is off/ );
} );
