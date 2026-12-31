import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createViewAutosave, type SendOutcome } from "@/features/dashboard/controllers/viewAutosave";

type Timer = { at: number; run: () => void };

// Time moves only when a test moves it, and each send is answered by the test.
function schedule( answer: ( id: string ) => SendOutcome | Promise<SendOutcome> = () => "sent" ) {
	let now                        = 0;
	let next                       = 0;
	const timers                   = new Map<number, Timer>();
	const sent: [string, number][] = [];
	const autosave                 = createViewAutosave( {
		now: () => now,
		after: ( ms, run ) => {
			const timer = ++next;
			timers.set( timer, { at: now + ms, run } );
			return () => {
				timers.delete( timer );
			};
		},
	} );
	autosave.sendWith( async ( id ) => {
		sent.push( [ id, now ] );
		return answer( id );
	} );

	async function pass( ms: number ) {
		const end = now + ms;
		for ( ;; ) {
			const due = [ ...timers ]
				.filter( ( [ , timer ] ) => timer.at <= end )
				.sort( ( [ , left ], [ , right ] ) => left.at - right.at )[ 0 ];
			if ( !due ) {
				break;
			}
			timers.delete( due[ 0 ] );
			now       = due[ 1 ].at;
			due[ 1 ].run();
			await settle();
		}
		now       = end;
	}

	return { autosave, sent, pass };
}

// A send that stays out until the test lets it come back.
function held() {
	const waiting: ( ( outcome: SendOutcome ) => void )[] = [];
	return {
		answer: () => new Promise<SendOutcome>( ( resolve ) => waiting.push( resolve ) ),
		release: async ( outcome: SendOutcome = "sent" ) => {
			waiting.shift()?.( outcome );
			await settle();
		},
	};
}

test( "an edit goes a pause after the last one, each view on its own", async () => {
	const { autosave, sent, pass } = schedule();
	autosave.edit( "a" );
	await pass( 1000 );
	autosave.edit( "a" );
	autosave.edit( "b" );
	await pass( 1499 );
	assert.deepEqual( sent, [] );
	await pass( 1 );
	assert.deepEqual( sent, [
		[ "a", 2500 ],
		[ "b", 2500 ],
	] );
	assert.equal( autosave.state().size, 0 );
} );

test( "edits that never pause go every ten seconds", async () => {
	const { autosave, sent, pass } = schedule();
	for ( let second = 0; second < 25; second++ ) {
		autosave.edit( "a" );
		await pass( 1000 );
	}
	await pass( 1500 );
	assert.deepEqual(
		sent.map( ( [ , at ] ) => at ),
		[ 10_000, 20_000, 25_500 ]
	);
} );

test( "a view is never sent twice at once, and an edit made meanwhile follows", async () => {
	const send                     = held();
	const { autosave, sent, pass } = schedule( send.answer );
	autosave.edit( "a" );
	await pass( 1500 );
	autosave.edit( "a" );
	autosave.flush();
	await pass( 20_000 );
	assert.equal( sent.length, 1 );
	await send.release();
	await pass( 0 );
	assert.equal( sent.length, 2 );
	await send.release();
	assert.equal( autosave.state().size, 0 );
} );

test( "a passing failure is tried again, further apart each time, and typing does not hurry it", async () => {
	let outcome: SendOutcome       = "failed";
	const { autosave, sent, pass } = schedule( () => outcome );
	autosave.edit( "a" );
	await pass( 1500 + 2000 + 4000 + 8000 + 16_000 + 30_000 + 30_000 );
	assert.deepEqual(
		sent.map( ( [ , at ] ) => at ),
		[ 1500, 3500, 7500, 15_500, 31_500, 61_500, 91_500 ]
	);
	assert.equal( autosave.state().get( "a" ), "failed" );
	autosave.edit( "a" );
	await pass( 29_999 );
	assert.equal( sent.length, 7 );
	outcome                        = "sent";
	await pass( 1 );
	assert.equal( autosave.state().size, 0 );
} );

test( "a view that cannot be sent waits for an edit or for the cause to pass", async () => {
	let outcome: SendOutcome       = "signedOut";
	const { autosave, sent, pass } = schedule( () => outcome );
	autosave.edit( "a" );
	await pass( 60_000 );
	assert.equal( sent.length, 1 );
	assert.equal( autosave.state().get( "a" ), "signedOut" );
	autosave.edit( "a" );
	await pass( 1500 );
	assert.equal( sent.length, 2 );
	autosave.flush();
	assert.equal( sent.length, 2 );
	outcome                        = "sent";
	autosave.resume();
	await pass( 0 );
	assert.equal( sent.length, 3 );
	assert.equal( autosave.state().size, 0 );
} );

test( "an edit stops saying what it may have put right", async () => {
	const { autosave, pass } = schedule( () => "nameRequired" );
	autosave.edit( "a" );
	await pass( 1500 );
	assert.equal( autosave.state().get( "a" ), "nameRequired" );
	autosave.edit( "a" );
	assert.equal( autosave.state().get( "a" ), null );
} );

test( "a send that only read first is made again at once and says nothing", async () => {
	const answers: SendOutcome[]   = [ "again", "sent" ];
	const { autosave, sent, pass } = schedule( () => answers.shift()! );
	autosave.edit( "a" );
	await pass( 1500 );
	assert.equal( autosave.state().get( "a" ), null );
	await pass( 100 );
	assert.deepEqual(
		sent.map( ( [ , at ] ) => at ),
		[ 1500, 1600 ]
	);
	assert.equal( autosave.state().size, 0 );
} );

test( "leaving the page sends what waits, once", async () => {
	const { autosave, sent, pass } = schedule();
	autosave.edit( "a" );
	autosave.flush();
	await settle();
	await pass( 20_000 );
	assert.deepEqual( sent, [ [ "a", 0 ] ] );
} );

test( "cancelling stops the timers, and nothing follows a send that was out", async () => {
	const send                     = held();
	const { autosave, sent, pass } = schedule( send.answer );
	autosave.edit( "a" );
	await pass( 1500 );
	autosave.edit( "a" );
	autosave.edit( "b" );
	autosave.cancelAll();
	await send.release( "failed" );
	await pass( 60_000 );
	assert.equal( sent.length, 1 );
	assert.equal( autosave.state().size, 0 );
} );

test( "a view let go of is forgotten", async () => {
	const { autosave, sent, pass } = schedule();
	autosave.edit( "a" );
	autosave.edit( "b" );
	autosave.keep( ( id ) => id === "b" );
	await pass( 1500 );
	assert.deepEqual( sent, [ [ "b", 1500 ] ] );
} );
