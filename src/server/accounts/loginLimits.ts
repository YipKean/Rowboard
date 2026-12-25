import "server-only";

export type LoginKeys = { username: string; address: string };

type Kind           = "pair" | "address" | "user";
type Outcome        = "failed" | "succeeded" | "cancelled";
/** `pending` holds attempts still being checked, for a counter kept in memory. */
export type Counter = {
	kind: Kind;
	startedAt: number;
	failures: number;
	lastFailedAt: number;
	pending: Set<{ time: number }>;
};

/** Counts sign-in attempts: in this process below, or in the database in loginLimitsPg.ts. */
export type LoginLimits = {
	/** Seconds until these keys may try again; 0 when free. */
	wait( keys: LoginKeys ): number | Promise<number>;
	/** Reserves one attempt or returns the wait in seconds without reserving anything. */
	attempt( keys: LoginKeys ): AttemptResult | Promise<AttemptResult>;
};
type AttemptResult      = number | { finish: ( outcome: Outcome ) => void | Promise<void> };

const MINUTE = 60_000;
const HOUR   = 60 * MINUTE;

// One username from one address: 5 tries, then a lock that doubles from 1 minute up to 1 hour.
const PAIR_FREE      = 5;
const PAIR_MAX_LOCK  = HOUR;
const PAIR_FORGET    = 24 * HOUR;
// One address, any username.
const ADDRESS_LIMIT  = 20;
const ADDRESS_WINDOW = 15 * MINUTE;
// One username, every address: the backstop against many addresses at once.
const USER_LIMIT     = 100;
const USER_WINDOW    = HOUR;
const USER_LOCK      = 15 * MINUTE;

// Usernames are 3 to 64 characters, so a longer one names no account and needs no more of its text.
const NAME_KEY_LENGTH = 64;

/** The three counters of one attempt: this name from this address, the address, and the name. */
export function limitKeys( { username, address }: LoginKeys ): [string, Kind][] {
	const name = username.slice( 0, NAME_KEY_LENGTH );
	return [
		[ `pair\u0000${ name }\u0000${ address }`, "pair" ],
		[ `address\u0000${ address }`, "address" ],
		[ `user\u0000${ name }`, "user" ],
	];
}

function _lastAt( counter: Counter ) {
	let latest = counter.lastFailedAt;
	for ( const attempt of counter.pending ) {
		latest = Math.max( latest, attempt.time );
	}
	return latest;
}

function _lockedUntil( counter: Counter | undefined ) {
	if ( !counter ) {
		return 0;
	}
	const total = counter.failures + counter.pending.size;
	switch ( counter.kind ) {
		case "pair":
			return total < PAIR_FREE
				? 0
				: _lastAt( counter ) + Math.min( PAIR_MAX_LOCK, MINUTE * 2 ** ( total - PAIR_FREE ) );
		case "address":
			return total < ADDRESS_LIMIT ? 0 : counter.startedAt + ADDRESS_WINDOW;
		case "user":
			return total < USER_LIMIT ? 0 : _lastAt( counter ) + USER_LOCK;
	}
}

export function expiresAt( counter: Counter ) {
	if ( counter.kind === "pair" ) {
		return _lastAt( counter ) + PAIR_FORGET;
	}
	const window = counter.kind === "address" ? ADDRESS_WINDOW : USER_WINDOW;
	return Math.max( counter.startedAt + window, _lockedUntil( counter ) );
}

/** Seconds until the last of these locks ends; 0 when none is locked. */
export function lockedSeconds( counters: ( Counter | undefined )[], time: number ) {
	const lockEnd = Math.max( ...counters.map( _lockedUntil ) );
	return lockEnd > time ? Math.ceil( ( lockEnd - time ) / 1000 ) : 0;
}

/**
 * Sign-in attempt counters, kept in this server process: one process serves every request, and a
 * restart clears every lock. An attempt is counted before the password is checked, so parallel
 * requests cannot all slip past the limit while scrypt runs. Only wrong credentials keep a count.
 */
export function createLoginLimits( { now = Date.now, maxEntries = 10_000 } = {} ) {
	const counters = new Map<string, Counter>();

	// Re-inserting keeps the Map in order of last use, so the cap drops the counter idle longest.
	function _store( key: string, counter: Counter ) {
		counters.delete( key );
		counters.set( key, counter );
		while ( counters.size > maxEntries ) {
			counters.delete( counters.keys().next().value as string );
		}
	}

	function _prune( time: number ) {
		for ( const [ key, counter ] of counters ) {
			if ( expiresAt( counter ) <= time ) {
				counters.delete( key );
			}
		}
	}

	/** Seconds until these keys may try again; 0 when free. */
	function wait( keys: LoginKeys ) {
		return lockedSeconds(
			limitKeys( keys ).map( ( [ key ] ) => counters.get( key ) ),
			now()
		);
	}

	/** Reserves one attempt or returns the wait in seconds without reserving anything. */
	function attempt( keys: LoginKeys ): number | { finish: ( outcome: Outcome ) => void } {
		const locked      = wait( keys );
		if ( locked > 0 ) {
			return locked;
		}
		const time        = now();
		const reservation = { time };
		_prune( time );
		const reserved    = limitKeys( keys ).map( ( [ key, kind ] ) => {
			const counter = counters.get( key ) ?? {
				kind,
				startedAt: time,
				failures: 0,
				lastFailedAt: 0,
				pending: new Set<{ time: number }>(),
			};
			counter.pending.add( reservation );
			_store( key, counter );
			return { key, counter };
		} );

		return {
			finish( outcome ) {
				for ( const { key, counter } of reserved ) {
					// An expired, evicted, or already-settled reservation cannot touch a newer counter.
					if ( counters.get( key ) !== counter || !counter.pending.delete( reservation ) ) {
						continue;
					}
					if ( outcome === "failed" ) {
						counter.failures++;
						counter.lastFailedAt = Math.max( counter.lastFailedAt, time );
					} else if ( outcome === "succeeded" && counter.kind === "pair" ) {
						counter.failures     = 0;
						counter.lastFailedAt = 0;
					}
					if ( counter.failures === 0 && counter.pending.size === 0 ) {
						counters.delete( key );
					}
				}
			},
		};
	}

	return { attempt, wait };
}

export const loginLimits = createLoginLimits();
