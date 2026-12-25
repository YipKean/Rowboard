import { parseLiveSources, type LiveSource } from "@/lib/datasets/liveSources";
import { workspaceStorage } from "@/lib/session/scopedStorage";

const CACHE_KEY     = "general-data-dashboard.live-sources.v1";
const FIRST_LOAD_MS = 8000;
// With a stored list to fall back on, a slow server does not hold up the page as long.
const REFRESH_MS    = 3000;

function _stored(): LiveSource[] | null {
	try {
		const text = workspaceStorage.get( CACHE_KEY );
		return text ? parseLiveSources( JSON.parse( text ) ) : null;
	} catch {
		return null;
	}
}

function _store( sources: LiveSource[] ) {
	try {
		workspaceStorage.set( CACHE_KEY, JSON.stringify( sources ) );
	} catch {
		// Without the stored copy, only opening offline loses the extra sources.
	}
}

/** The server's list, or the last one this browser saw when the server cannot be read or wants a sign-in. */
export async function loadLiveSources(): Promise<LiveSource[]> {
	const stored = _stored();
	try {
		const response = await fetch( "/api/sources", {
			cache: "no-store",
			signal: AbortSignal.timeout( stored ? REFRESH_MS : FIRST_LOAD_MS ),
		} );
		const sources  = response.ok ? parseLiveSources( ( await response.json() )?.sources ) : null;
		if ( sources ) {
			_store( sources );
		}
		return sources ?? stored ?? [];
	} catch {
		return stored ?? [];
	}
}
