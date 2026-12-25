import assert from "node:assert/strict";
import { test } from "node:test";
import { replaceFile } from "@/server/fileStore";

function failing( code: string, times: number ) {
	const calls: string[] = [];
	const move            = async ( from: string ) => {
		calls.push( from );
		if ( calls.length <= times ) {
			throw Object.assign( new Error( code ), { code } );
		}
	};
	return { calls, move };
}

test( "a replace refused while the file is held open succeeds once it is released", async () => {
	const { calls, move } = failing( "EPERM", 2 );
	await replaceFile( "a.tmp", "a", move );
	assert.equal( calls.length, 3 );
} );

test( "other errors are not retried", async () => {
	const { calls, move } = failing( "ENOENT", 1 );
	await assert.rejects( replaceFile( "a.tmp", "a", move ), { code: "ENOENT" } );
	assert.equal( calls.length, 1 );
} );

test( "a file that stays held fails after a bounded number of tries", async () => {
	const { calls, move } = failing( "EBUSY", Infinity );
	await assert.rejects( replaceFile( "a.tmp", "a", move ), { code: "EBUSY" } );
	assert.equal( calls.length, 6 );
} );
