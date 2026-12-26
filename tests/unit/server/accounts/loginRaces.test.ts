import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { needsRacePostgres, raceSchema } from "../../../support/racePostgres";
import type { LoginLimits } from "@/server/accounts/loginLimits";
import { postgresLoginLimits } from "@/server/accounts/loginLimitsPg";
import { openPostgres } from "@/server/postgres.mjs";
import { workspacePg } from "@/server/workspacePg.mjs";

// Sign-ins at the same moment in several server processes, each with connections of its own.

type Attempt = Exclude<Awaited<ReturnType<LoginLimits["attempt"]>>, number>;

let schema: Awaited<ReturnType<typeof raceSchema>>;
let pools: ReturnType<typeof openPostgres>[] = [];
let servers: LoginLimits[]                   = [];

before( async () => {
	if ( needsRacePostgres ) {
		return;
	}
	schema  = await raceSchema();
	pools   = Array.from( { length: 3 }, () => openPostgres( schema.url ) );
	// Their first statements also set the empty database up together.
	servers = pools.map( ( pool ) => postgresLoginLimits( workspacePg( pool ) ) );
} );

after( async () => {
	if ( needsRacePostgres ) {
		return;
	}
	await Promise.all( pools.map( ( pool ) => pool.close() ) );
	await schema.drop();
} );

async function _attempts( count: number, keys: ( index: number ) => { username: string; address: string } ) {
	const results = await Promise.all(
		Array.from( { length: count }, ( _, index ) => servers[ index % 3 ].attempt( keys( index ) ) )
	);
	return results.filter( ( result ): result is Attempt => typeof result !== "number" );
}

test( "of guesses sent together to three servers, five are checked", { skip: needsRacePostgres }, async () => {
	const keys                 = { username: "owner1", address: "203.0.113.5" };
	const [ right, ...others ] = await _attempts( 12, () => keys );
	assert.equal( others.length, 4 );
	assert.ok( ( await servers[ 0 ].wait( keys ) ) > 0 );
	// The right password arrives among the wrong ones, in any order: those that settle later still count.
	await right.finish( "succeeded" );
	await Promise.all( others.map( ( attempt ) => attempt.finish( "failed" ) ) );
	assert.equal( await servers[ 1 ].wait( keys ), 0 );
	const [ fifth ]            = await _attempts( 3, () => keys );
	await fifth.finish( "failed" );
	assert.ok( ( await servers[ 2 ].wait( keys ) ) > 0 );
} );

test(
	"names and addresses that cross never block each other for good",
	{ skip: needsRacePostgres },
	async () => {
		const outcomes = [ "failed", "succeeded", "cancelled" ] as const;
		for ( let round = 0; round < 6; round++ ) {
			const attempts = await _attempts( 9, ( index ) => ( {
				username: `cross${ index % 3 }`,
				address: `198.51.100.${ ( index + round ) % 2 }`,
			} ) );
			await Promise.all(
				attempts.map( ( attempt, index ) => attempt.finish( outcomes[ ( index + round ) % 3 ] ) )
			);
		}
		const { rows } = await pools[ 0 ].query( "SELECT 1 FROM login_reservations" );
		assert.equal( rows.length, 0 );
	}
);
