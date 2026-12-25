import { test, expect } from "@playwright/test";
test.beforeEach( async ( { request } ) => {
	await request.post( "http://127.0.0.1:3100/__test/reset" );
} );
test( "proxy keeps credentials private and bounds read requests", async ( { request } ) => {
	const missing = await request.get( "/api/notifications" );
	expect( missing.status() ).toBe( 401 );
	const wrong   = await request.get( "/api/notifications", {
		headers: { Authorization: "Bearer ingestion-test" },
	} );
	expect( wrong.status() ).toBe( 403 );
	const invalid = await request.get( "/api/notifications?limit=500", {
		headers: { Authorization: "Bearer browser-test" },
	} );
	expect( invalid.status() ).toBe( 400 );
	const good    = await request.get( "/api/notifications?limit=1", {
		headers: { Authorization: "Bearer browser-test" },
	} );
	expect( good.status() ).toBe( 200 );
	expect( good.headers()[ "cache-control" ] ).toBe( "no-store" );
	expect( ( await good.json() ).items ).toHaveLength( 1 );
} );
