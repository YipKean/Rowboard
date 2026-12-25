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
