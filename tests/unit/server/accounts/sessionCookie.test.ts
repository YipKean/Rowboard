import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionCookie } from "@/server/accounts/sessionCookie";

function request( url: string, forwardedProto?: string ) {
	return new Request( url, { headers: forwardedProto ? { "x-forwarded-proto": forwardedProto } : {} } );
}

test( "the session cookie is HttpOnly and SameSite=Lax, and Secure only over https", () => {
	assert.equal(
		sessionCookie( "abc", 60, request( "http://dash.test/api/session" ) ),
		"dashboard_session=abc; Path=/; Max-Age=60; HttpOnly; SameSite=Lax"
	);
	assert.match( sessionCookie( "abc", 60, request( "https://dash.test/api/session" ) ), /; Secure$/ );
} );

test( "a proxy that ends https makes the cookie Secure through x-forwarded-proto", () => {
	assert.match( sessionCookie( "abc", 60, request( "http://dash.test/", "https" ) ), /; Secure$/ );
	assert.match( sessionCookie( "abc", 60, request( "http://dash.test/", " HTTPS , http" ) ), /; Secure$/ );
	assert.doesNotMatch( sessionCookie( "abc", 60, request( "http://dash.test/", "http, https" ) ), /Secure/ );
} );
