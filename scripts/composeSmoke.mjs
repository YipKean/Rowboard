import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const project = `notification-smoke-${ process.pid }`;
const env     = {
	...process.env,
	RECEIVER_URL: "http://127.0.0.1:1",
	DASHBOARD_PORT: process.env.SMOKE_DASHBOARD_PORT || "3201",
};
function compose( ...args ) {
	const result = spawnSync( "docker", [ "compose", "-p", project, ...args ], { env, encoding: "utf8" } );
	if ( result.status !== 0 ) {
		throw new Error( result.stderr || "Compose failed." );
	}
	return result.stdout.trim();
}
const origin  = `http://127.0.0.1:${ env.DASHBOARD_PORT }`;
const headers = { Authorization: "Bearer synthetic-reader" };
try {
	compose( "config", "--quiet" );
	console.log( "Building isolated smoke-test images..." );
	compose( "build" );
	compose( "up", "-d", "--wait" );
	assert.notEqual( compose( "exec", "-T", "dashboard", "id", "-u" ), "0" );
	assert.equal( ( await fetch( `${ origin }/api/health` ) ).status, 200 );
	assert.equal( ( await fetch( `${ origin }/api/notifications` ) ).status, 401 );
	const html  = await ( await fetch( origin ) ).text();
	const asset = html.match( /src="([^" ]+\.js[^" ]*)"/ )?.[ 1 ];
	assert.ok( asset );
	assert.equal( ( await fetch( new URL( asset.replaceAll( "&amp;", "&" ), origin ) ) ).status, 200 );
	assert.equal( ( await fetch( `${ origin }/api/notifications`, { headers } ) ).status, 503 );
	console.log(
		"PASS: independent dashboard, non-root container, assets, authentication and upstream outage."
	);
} finally {
	// Remove only the isolated smoke-test Compose project.
	compose( "down" );
}
