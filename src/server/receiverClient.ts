import "server-only";
import { sourceOrigin } from "./liveSources";
import { builtInReceiver, isBuiltInSource, readBuiltIn } from "./notifications/builtInReceiver";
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
