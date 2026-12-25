import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addAccount } from "../../../support/accounts";
import { tempDataDir } from "../../../support/serverSession";
import * as sessionRoute from "@/app/api/session/route";

function withClientHeader( context: TestContext ) {
	const original               = process.env.CLIENT_IP_HEADER;
	process.env.CLIENT_IP_HEADER = "cf-connecting-ip";
	context.after( () => {
		if ( original === undefined ) {
			delete process.env.CLIENT_IP_HEADER;
		} else {
			process.env.CLIENT_IP_HEADER = original;
		}
	} );
}

function signIn( address: string, password: string ) {
	return sessionRoute.POST(
		new Request( "http://localhost/api/session", {
			method: "POST",
			headers: { "content-type": "application/json", "cf-connecting-ip": address },
			body: JSON.stringify( { username: "owner1", password } ),
		} )
	);
}

test( "after 5 wrong passwords from one address, sign-in answers 429 with Retry-After there only", async ( context ) => {
	const dir     = await tempDataDir( context );
	withClientHeader( context );
	await addAccount( dir, "owner" );
	for ( let index = 0; index < 5; index++ ) {
		assert.equal( ( await signIn( "203.0.113.5", "wrong-password" ) ).status, 401 );
	}
	const limited = await signIn( "203.0.113.5", "password1234" );
	assert.equal( limited.status, 429 );
	assert.equal( limited.headers.get( "Set-Cookie" ), null );
	const body    = await limited.json();
	assert.equal( body.error, "Too many sign-in attempts. Try again in 1 minute." );
	// The lock started with the 5th attempt, a scrypt check before this one.
	assert.ok( body.retryAfter > 50 && body.retryAfter <= 60 );
	assert.equal( limited.headers.get( "Retry-After" ), String( body.retryAfter ) );
	assert.equal( ( await signIn( "198.51.100.7", "password1234" ) ).status, 200 );
} );
