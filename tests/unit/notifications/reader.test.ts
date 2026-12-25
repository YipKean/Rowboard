import assert from "node:assert/strict";
import { test } from "node:test";
import { readNotifications } from "@/features/notifications/server/notificationsReader";
const headers = { Authorization: "Bearer synthetic-reader" };
test( "proxy forwards only the read credential, disables caching and redirects", async () => {
	const original   = globalThis.fetch;
	globalThis.fetch = async ( input, options ) => {
		assert.equal( String( input ), "http://127.0.0.1:3000/api/notifications?limit=1" );
		assert.deepEqual( options?.headers, headers );
		assert.equal( options?.redirect, "error" );
		assert.equal( options?.cache, "no-store" );
		return Response.json( { items: [], nextCursor: null } );
	};
	try {
		const response = await readNotifications(
			new Request( "http://localhost/api/notifications?limit=1", { headers } ),
			"list"
		);
		assert.equal( response.status, 200 );
		assert.equal( response.headers.get( "cache-control" ), "no-store" );
	} finally {
		globalThis.fetch = original;
	}
} );
test( "proxy sanitizes upstream errors, malformed bodies, timeouts and disconnects", async () => {
	const original = globalThis.fetch;
	try {
		for ( const [ result, status ] of [
			[ () => Response.json( { secret: "private" }, { status: 500 } ), 502 ],
			[ () => Response.json( { items: null } ), 502 ],
			[ () => new Response( "invalid-json" ), 502 ],
			[
				() => {
					throw new DOMException( "private", "TimeoutError" );
				},
				504,
			],
			[
				() => {
					throw new Error( "private" );
				},
				503,
			],
		] as const ) {
			globalThis.fetch = async () => result();
			const response   = await readNotifications(
				new Request( "http://localhost/api/notifications", { headers } ),
				"list"
			);
			assert.equal( response.status, status );
			assert.equal( ( await response.text() ).includes( "private" ), false );
		}
	} finally {
		globalThis.fetch = original;
	}
} );
