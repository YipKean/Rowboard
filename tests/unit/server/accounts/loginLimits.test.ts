import assert from "node:assert/strict";
import { test } from "node:test";
import { createLoginLimits } from "@/server/accounts/loginLimits";

const MINUTE = 60_000;

type Keys = { username: string; address: string };

function failAttempt( limits: ReturnType<typeof createLoginLimits>, keys: Keys ) {
	const attempt = limits.attempt( keys );
	if ( typeof attempt === "number" ) {
		return attempt;
	}
	attempt.finish( "failed" );
	return 0;
}

function accepted( limits: ReturnType<typeof createLoginLimits>, keys: Keys ) {
	const attempt = limits.attempt( keys );
	assert.ok( typeof attempt !== "number" );
	return attempt;
}

function limitsWithClock( maxEntries?: number ) {
	let time     = 1_000_000;
	const limits = createLoginLimits( { now: () => time, maxEntries } );
	return { limits, advance: ( ms: number ) => ( time += ms ) };
}

function failTimes(
	limits: ReturnType<typeof createLoginLimits>,
	keys: { username: string; address: string },
	count: number
) {
	for ( let index = 0; index < count; index++ ) {
		assert.equal( failAttempt( limits, keys ), 0, `attempt ${ index + 1 } should be allowed` );
	}
}

test( "one username from one address gets 5 tries, then a lock doubling from 1 minute up to 1 hour", () => {
	const { limits, advance } = limitsWithClock();
	const keys                = { username: "owner", address: "203.0.113.5" };
	failTimes( limits, keys, 5 );
	assert.equal( failAttempt( limits, keys ), 60 );

	const locks: number[] = [];
	for ( let round = 0; round < 9; round++ ) {
		advance( limits.wait( keys ) * 1000 );
		assert.equal( failAttempt( limits, keys ), 0 );
		locks.push( limits.wait( keys ) );
	}
	assert.deepEqual( locks, [ 120, 240, 480, 960, 1920, 3600, 3600, 3600, 3600 ] );
} );

test( "a right password clears that username and address", () => {
	const { limits } = limitsWithClock();
	const keys       = { username: "owner", address: "203.0.113.5" };
	failTimes( limits, keys, 4 );
	accepted( limits, keys ).finish( "succeeded" );
	assert.equal( limits.wait( keys ), 0 );
	failTimes( limits, keys, 5 );
	assert.equal( failAttempt( limits, keys ), 60 );
} );

test( "a locked attempt is not counted and does not extend the lock", () => {
	const { limits, advance } = limitsWithClock();
	const keys                = { username: "owner", address: "203.0.113.5" };
	failTimes( limits, keys, 5 );
	advance( 30_000 );
	assert.equal( failAttempt( limits, keys ), 30 );
	assert.equal( failAttempt( limits, keys ), 30 );
	advance( 30_000 );
	assert.equal( failAttempt( limits, keys ), 0 );
	assert.equal( limits.wait( keys ), 120 );
} );

test( "a stranger's failures lock only their own address for that username", () => {
	const { limits } = limitsWithClock();
	failTimes( limits, { username: "owner", address: "198.51.100.7" }, 5 );
	assert.ok( failAttempt( limits, { username: "owner", address: "198.51.100.7" } ) > 0 );
	assert.equal( failAttempt( limits, { username: "owner", address: "203.0.113.5" } ), 0 );
} );

test( "one address gets 20 tries across usernames in 15 minutes", () => {
	const { limits, advance } = limitsWithClock();
	const address             = "203.0.113.5";
	advance( MINUTE );
	for ( let index = 0; index < 20; index++ ) {
		assert.equal( failAttempt( limits, { username: `name${ index }`, address } ), 0 );
	}
	advance( 5 * MINUTE );
	assert.equal( failAttempt( limits, { username: "fresh", address } ), 10 * 60 );
	assert.equal( failAttempt( limits, { username: "fresh", address: "198.51.100.7" } ), 0 );
	advance( 10 * MINUTE );
	assert.equal( failAttempt( limits, { username: "fresh", address } ), 0 );
} );

test( "one username gets 100 tries from every address in an hour, then 15-minute locks", () => {
	const { limits, advance } = limitsWithClock();
	for ( let index = 0; index < 100; index++ ) {
		assert.equal(
			failAttempt( limits, { username: "owner", address: `10.0.${ index >> 8 }.${ index & 255 }` } ),
			0
		);
	}
	assert.equal( failAttempt( limits, { username: "owner", address: "203.0.113.5" } ), 15 * 60 );
	assert.equal( failAttempt( limits, { username: "someone", address: "203.0.113.5" } ), 0 );
	advance( 15 * MINUTE );
	assert.equal( failAttempt( limits, { username: "owner", address: "203.0.113.5" } ), 0 );
	assert.equal( failAttempt( limits, { username: "owner", address: "203.0.113.6" } ), 15 * 60 );
} );

test( "a success hands back its address and username count, and lifts a lock it started", () => {
	const { limits } = limitsWithClock();
	const address    = "203.0.113.5";
	for ( let index = 0; index < 19; index++ ) {
		failAttempt( limits, { username: `name${ index }`, address } );
	}
	const attempt    = accepted( limits, { username: "owner", address } );
	assert.ok( limits.wait( { username: "other", address } ) > 0 );
	attempt.finish( "succeeded" );
	assert.equal( failAttempt( limits, { username: "other", address } ), 0 );
	assert.ok( failAttempt( limits, { username: "another", address } ) > 0 );
} );

test( "a username and address with no failure for 24 hours start again", () => {
	const { limits, advance } = limitsWithClock();
	const keys                = { username: "owner", address: "203.0.113.5" };
	failTimes( limits, keys, 4 );
	advance( 24 * 60 * MINUTE );
	failTimes( limits, keys, 4 );
	assert.equal( limits.wait( keys ), 0 );
} );

test( "past the cap the counter idle longest is dropped and the newest is kept", () => {
	const { limits } = limitsWithClock( 6 );
	const first      = { username: "first", address: "203.0.113.5" };
	const newest     = { username: "newest", address: "198.51.100.9" };
	failTimes( limits, first, 5 );
	assert.equal( limits.wait( first ), 60 );
	failAttempt( limits, { username: "second", address: "198.51.100.8" } );
	failTimes( limits, newest, 5 );
	assert.equal( limits.wait( first ), 0 );
	assert.equal( limits.wait( newest ), 60 );
} );

test( "cancellation is idempotent and does not alter real failure thresholds", () => {
	const { limits, advance } = limitsWithClock();
	const keys                = { username: "owner", address: "203.0.113.5" };
	failTimes( limits, keys, 4 );
	const attempt             = accepted( limits, keys );
	assert.equal( limits.wait( keys ), 60 );
	attempt.finish( "cancelled" );
	attempt.finish( "cancelled" );
	assert.equal( limits.wait( keys ), 0 );
	failTimes( limits, keys, 1 );
	assert.equal( limits.wait( keys ), 60 );
	advance( MINUTE );
	accepted( limits, keys ).finish( "cancelled" );
	assert.equal( limits.wait( keys ), 0 );
	failTimes( limits, keys, 1 );
	assert.equal( limits.wait( keys ), 120 );
} );

test( "a late cancellation does not affect the replacement counters", () => {
	const { limits, advance } = limitsWithClock();
	const keys                = { username: "owner", address: "203.0.113.5" };
	const old                 = accepted( limits, keys );
	advance( 24 * 60 * MINUTE );
	const fresh               = accepted( limits, keys );
	fresh.finish( "failed" );
	old.finish( "cancelled" );
	fresh.finish( "cancelled" );
	failTimes( limits, keys, 4 );
	assert.equal( limits.wait( keys ), 60 );
} );
