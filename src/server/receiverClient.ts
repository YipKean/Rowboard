import "server-only";
import { FIRST_SOURCE_ID } from "@/lib/datasets/liveSources";
import { liveSources, sourceOrigin } from "./liveSources";
import { builtInReceiver, isBuiltInSource, readBuiltIn } from "./notifications/builtInReceiver";
import type { TokenSource } from "./sourceTokenStore";

// Stands in for an address where the built-in receiver keeps the source, so its token never leaves here.
const BUILT_IN = "built-in";

/** Reads from a live source; no ID means the first one. Null when the server lists no such source. */
export async function receiverRead(
	sourceId: string | null,
	path: string,
	token: string,
	signal: AbortSignal
) {
	if ( isBuiltInSource( sourceId ) ) {
		return readBuiltIn( sourceId, path, token, builtInReceiver() );
	}
	const origin = sourceOrigin( sourceId );
	if ( !origin ) {
		return null;
	}
	return fetch( `${ origin }${ path }`, {
		headers: { Authorization: token },
		cache: "no-store",
		redirect: "error",
		signal: AbortSignal.any( [ signal, AbortSignal.timeout( 8000 ) ] ),
	} );
}

/** A source by the ID the browser knows it by, where null also means the first one. Null when there is none. */
export function tokenSource( sourceId: string | null ): TokenSource | null {
	const id     = sourceId ?? FIRST_SOURCE_ID;
	const asked  = id === FIRST_SOURCE_ID ? null : id;
	const origin = isBuiltInSource( asked ) ? BUILT_IN : sourceOrigin( asked );
	return origin ? { id, origin } : null;
}

/** Every source that reads with a token: the first one and those in LIVE_SOURCES. */
export function tokenSources() {
	return [ null, ...liveSources().map( ( { id } ) => id ) ].map( tokenSource ).filter( ( source ) => source !== null );
}
