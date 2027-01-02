import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { goesToWelcome, showsWelcome, welcomeCookie } from "@/lib/welcome/welcomeVisit";

const OPENING = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-site": "none" };

function visit( headers: Record<string, string>, rest: { signedIn?: boolean; shown?: string } = {} ) {
	return goesToWelcome( { headers: new Headers( headers ), signedIn: false, shown: undefined, ...rest } );
}

describe( "goesToWelcome", () => {
	test( "sends a new visitor to the welcome page, typed in or from another site", () => {
		assert.equal( visit( OPENING ), true );
		assert.equal( visit( { ...OPENING, "sec-fetch-site": "cross-site" } ), true );
	} );

	test( "leaves a browser alone once it was shown the page", () => {
		assert.equal( visit( OPENING, { shown: "shown" } ), false );
	} );

	test( "leaves someone who signed in alone", () => {
		assert.equal( visit( OPENING, { signedIn: true } ), false );
	} );

	test( "lets a link inside Rowboard through without any cookie", () => {
		assert.equal( visit( { ...OPENING, "sec-fetch-site": "same-origin" } ), false );
	} );

	test( "leaves requests that are not a person opening a page alone", () => {
		// The service worker reads the dashboard for offline use, without cookies.
		assert.equal(
			visit( { "sec-fetch-mode": "cors", "sec-fetch-dest": "empty", "sec-fetch-site": "same-origin" } ),
			false
		);
		assert.equal( visit( { ...OPENING, "sec-fetch-dest": "iframe" } ), false );
		// A link preview, a health check or an old browser sends none of these headers.
		assert.equal( visit( {} ), false );
	} );
} );

describe( "showsWelcome", () => {
	test( "counts a page someone opened, and not one fetched ahead of time", () => {
		assert.equal( showsWelcome( new Headers( OPENING ) ), true );
		assert.equal( showsWelcome( new Headers( { ...OPENING, "sec-purpose": "prefetch" } ) ), false );
		assert.equal( showsWelcome( new Headers( { ...OPENING, "sec-purpose": "prefetch;prerender" } ) ), false );
		assert.equal( showsWelcome( new Headers() ), false );
	} );
} );

test( "welcomeCookie lasts a year, hides from scripts and is Secure only over HTTPS", () => {
	assert.equal(
		welcomeCookie( false ),
		"dashboard_welcome=shown; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax"
	);
	assert.match( welcomeCookie( true ), /; Secure$/ );
} );
