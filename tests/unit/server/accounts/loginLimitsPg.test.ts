import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { testPostgres } from "../../../support/testPostgres";
import { createLoginLimits, type LoginLimits } from "@/server/accounts/loginLimits";
import { postgresLoginLimits } from "@/server/accounts/loginLimitsPg";
import { workspacePg } from "@/server/workspacePg.mjs";

const MINUTE                 = 60_000;
const HOUR                   = 60 * MINUTE;
const START                  = Date.parse( "2026-12-25T00:00:00.000Z" );
const { engine, connection } = testPostgres();
const db                     = workspacePg( connection );

after( () => engine.close() );
beforeEach( async () => {
	await db.query( "DELETE FROM login_attempts" );
} );

type Step = {
	after?: number;
	username?: string;
	address?: string;
	outcome?: "failed" | "succeeded" | "cancelled";
};

/** What each attempt is told: 0 when it may go ahead, or the seconds to wait. */
async function run( create: ( now: () => number ) => LoginLimits, steps: Step[] ) {
	let time             = START;
	const limits         = create( () => time );
	const told: number[] = [];
	for ( const {
		after: passed = 1000,
		username = "owner1",
		address = "203.0.113.5",
		outcome = "failed",
	} of steps ) {
		time         += passed;
		const attempt = await limits.attempt( { username, address } );
		told.push( typeof attempt === "number" ? attempt : 0 );
		if ( typeof attempt !== "number" ) {
			await attempt.finish( outcome );
			await attempt.finish( "failed" );
		}
	}
	return told;
}

function repeat( count: number, step: ( index: number ) => Step = () => ( {} ) ) {
	return Array.from( { length: count }, ( _, index ) => step( index ) );
}

const cases: Record<string, Step[]> = {
	"a name and address lock after 5, for longer each time": [
		...repeat( 7 ),
		{ after: MINUTE },
		{},
		{ after: 2 * MINUTE },
		{},
		{ after: 25 * HOUR },
		...repeat( 5 ),
	],
	"an address locks after 20 different names": repeat( 23, ( index ) => ( { username: `user${ index }` } ) ),
	"a name locks after 100 addresses": repeat( 102, ( index ) => ( {
		address: `203.0.113.${ index }`,
		after: 100,
	} ) ),
	"a right password clears the pair, a cancelled check counts nothing": [
		...repeat( 4 ),
		{ outcome: "succeeded" },
		...repeat( 4 ),
		...repeat( 3, () => ( { outcome: "cancelled" as const } ) ),
		{},
		{},
	],
};

for ( const [ name, steps ] of Object.entries( cases ) ) {
	test( `the database counts as the memory does: ${ name }`, async () => {
		const inMemory = await run( ( now ) => createLoginLimits( { now } ), steps );
		assert.ok( inMemory.some( ( wait ) => wait > 0 ) );
		assert.deepEqual( await run( ( now ) => postgresLoginLimits( db, now ), steps ), inMemory );
	} );
}

type Outcome = "failed" | "succeeded" | "cancelled";
type Event   =
	| { start: string; username?: string; address?: string }
	| { finish: string; outcome: Outcome }
	| { pass: number };

const NAMES     = [ "owner1", "editor1" ];
const ADDRESSES = [ "203.0.113.5", "198.51.100.7" ];

/** Attempts that overlap: what each is told, and every wait after each event. */
async function replay( create: ( now: () => number ) => LoginLimits, events: Event[] ) {
	let time                            = START;
	const limits                        = create( () => time );
	const open                          = new Map<string, { finish( outcome: Outcome ): void | Promise<void> }>();
	const told: ( number | number[] )[] = [];
	for ( const event of events ) {
		if ( "pass" in event ) {
			time += event.pass;
		} else if ( "start" in event ) {
			const attempt = await limits.attempt( {
				username: event.username ?? NAMES[ 0 ],
				address: event.address ?? ADDRESSES[ 0 ],
			} );
			told.push( typeof attempt === "number" ? attempt : 0 );
			if ( typeof attempt !== "number" ) {
				open.set( event.start, attempt );
			}
		} else {
			await open.get( event.finish )?.finish( event.outcome );
		}
		const waits = [];
		for ( const username of NAMES ) {
			for ( const address of ADDRESSES ) {
				waits.push( await limits.wait( { username, address } ) );
			}
		}
		told.push( waits );
	}
	return told;
}

function fail( ...names: string[] ): Event[] {
	return names.flatMap( ( name ) => [ { start: name }, { finish: name, outcome: "failed" as const } ] );
}

const overlaps: Record<string, Event[]> = {
	"a success keeps the other attempt's place": [
		{ start: "a" },
		{ start: "b" },
		{ finish: "a", outcome: "succeeded" },
		{ finish: "b", outcome: "failed" },
		...fail( "c", "d", "e", "f" ),
	],
	"a success clears the failures before it and no attempt still open": [
		...fail( "a", "b", "c" ),
		{ start: "d" },
		{ start: "e" },
		{ finish: "e", outcome: "succeeded" },
		...fail( "f", "g", "h", "i" ),
		{ finish: "d", outcome: "cancelled" },
		...fail( "j" ),
	],
	"a cancelled attempt gives back only its own place": [
		{ start: "a" },
		{ start: "b" },
		...fail( "c", "d", "e" ),
		{ finish: "a", outcome: "cancelled" },
		{ finish: "a", outcome: "cancelled" },
		{ finish: "b", outcome: "failed" },
		...fail( "f" ),
	],
	"an attempt from a forgotten count changes nothing in the new one": [
		{ start: "a" },
		{ start: "b" },
		{ start: "c" },
		{ pass: 25 * HOUR },
		...fail( "d", "e" ),
		{ finish: "a", outcome: "succeeded" },
		{ finish: "b", outcome: "cancelled" },
		{ finish: "c", outcome: "failed" },
		...fail( "f", "g", "h", "i" ),
	],
	"an attempt whose process ended keeps counting": [ { start: "a" }, ...fail( "b", "c", "d", "e", "f" ) ],
};

for ( const [ name, events ] of Object.entries( overlaps ) ) {
	test( `attempts that overlap count as in memory: ${ name }`, async () => {
		const inMemory = await replay( ( now ) => createLoginLimits( { now } ), events );
		assert.ok( inMemory.flat().some( ( wait ) => wait > 0 ) );
		assert.deepEqual( await replay( ( now ) => postgresLoginLimits( db, now ), events ), inMemory );
	} );
}

/** A repeatable mix of attempts. None is left open for minutes, except across a day, when all are forgotten. */
function randomEvents( seed: number, length: number ) {
	let state             = seed;
	const next            = ( below: number ) => {
		state = ( Math.imul( state, 1_103_515_245 ) + 12_345 ) >>> 0;
		return ( state >>> 8 ) % below;
	};
	const outcomes        = [ "failed", "failed", "failed", "succeeded", "cancelled" ] as const;
	const events: Event[] = [];
	let open: string[]    = [];
	for ( let index = 0; index < length; index++ ) {
		const choice = next( 10 );
		if ( choice < 5 ) {
			open.push( String( index ) );
			events.push( { start: String( index ), username: NAMES[ next( 2 ) ], address: ADDRESSES[ next( 2 ) ] } );
		} else if ( choice < 9 && open.length ) {
			const [ finish ] = open.splice( next( open.length ), 1 );
			events.push( { finish, outcome: outcomes[ next( 5 ) ] } );
		} else if ( next( 12 ) === 0 ) {
			events.push( { pass: 25 * HOUR } );
		} else {
			events.push( ...open.map( ( finish ) => ( { finish, outcome: outcomes[ next( 5 ) ] } ) ) );
			open = [];
			events.push( { pass: [ 1000, 30_000, MINUTE, 5 * MINUTE, 16 * MINUTE ][ next( 5 ) ] } );
		}
	}
	return events;
}

test( "random overlapping attempts count as in memory", async () => {
	for ( const seed of [ 1, 2, 3, 4 ] ) {
		await db.query( "DELETE FROM login_attempts" );
		const events   = randomEvents( seed, 120 );
		const inMemory = await replay( ( now ) => createLoginLimits( { now } ), events );
		assert.deepEqual(
			await replay( ( now ) => postgresLoginLimits( db, now ), events ),
			inMemory,
			`seed ${ seed }`
		);
	}
} );

test( "a right password clears attempts whose process ended, but none that may still be running", async () => {
	let time     = START;
	const limits = postgresLoginLimits( db, () => time );
	const keys   = { username: "owner1", address: "203.0.113.5" };
	const start  = async () => {
		const attempt = await limits.attempt( keys );
		assert.ok( typeof attempt !== "number" );
		return attempt;
	};
	const pairs  = async () =>
		(
			await db.query(
				"SELECT 1 FROM login_reservations JOIN login_attempts ON login_attempts.id = attempt_id WHERE kind = 'pair'"
			)
		).rows.length;
	const lost   = await start();
	time        += 6 * MINUTE;
	const slow   = await start();
	await ( await start() ).finish( "succeeded" );
	assert.equal( await pairs(), 1 );
	await lost.finish( "failed" );
	await slow.finish( "succeeded" );
	assert.equal( await pairs(), 0 );
	assert.deepEqual( ( await db.query( "SELECT 1 FROM login_attempts WHERE kind = 'pair'" ) ).rows, [] );
} );

test( "a wrong password that could not be settled still counts", async () => {
	let broken   = false;
	const limits = postgresLoginLimits( {
		query: db.query,
		transaction: ( work ) => ( broken ? Promise.reject( new Error( "connection lost" ) ) : db.transaction( work ) ),
	} );
	const keys   = { username: "owner1", address: "203.0.113.5" };
	for ( let index = 0; index < 5; index++ ) {
		const attempt = await limits.attempt( keys );
		assert.ok( typeof attempt !== "number" );
		broken        = true;
		await assert.rejects( async () => attempt.finish( "failed" ), /connection lost/ );
		broken        = false;
		await attempt.finish( "cancelled" );
	}
	assert.ok( ( await limits.wait( keys ) ) > 0 );
} );

test( "guesses sent together are counted before their passwords are checked", async () => {
	// Two sets of limits stand for two server processes.
	const servers  = [ postgresLoginLimits( db ), postgresLoginLimits( db ) ];
	const attempts = await Promise.all(
		repeat( 12 ).map( ( _, index ) =>
			servers[ index % 2 ].attempt( { username: "owner1", address: "203.0.113.5" } )
		)
	);
	assert.equal( attempts.filter( ( attempt ) => typeof attempt !== "number" ).length, 5 );
} );

test( "a locked visitor adds no rows, old rows go, and no name or address is stored", async () => {
	let time       = START;
	const limits   = postgresLoginLimits( db, () => time );
	for ( let index = 0; index < 25; index++ ) {
		await limits.attempt( { username: `user${ index }`, address: "203.0.113.5" } );
	}
	const { rows } = await db.query( "SELECT * FROM login_attempts" );
	// 20 allowed attempts: a row for the address, and two for each name.
	assert.equal( rows.length, 41 );
	assert.doesNotMatch( JSON.stringify( rows ), /user\d|203\.0/ );

	time += 25 * HOUR;
	await limits.attempt( { username: "owner1", address: "198.51.100.7" } );
	assert.equal( ( await db.query( "SELECT 1 FROM login_attempts" ) ).rows.length, 3 );
} );
