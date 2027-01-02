import { FIRST_SOURCE_ID, parseLiveSources, type LiveSource } from "@/lib/datasets/liveSources";
import { workspaceStorage } from "@/lib/session/scopedStorage";
import { holdsNoAccount } from "@/lib/session/session";

const CACHE_KEY     = "general-data-dashboard.live-sources.v1";
const DEMO_KEY      = "general-data-dashboard.demo.v1";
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

/** Whether this browser visits a public demo: what an answer said, or the last one that could be read. */
function _demo( answer?: { demo?: unknown } ) {
	try {
		if ( answer?.demo === true && holdsNoAccount() ) {
			workspaceStorage.set( DEMO_KEY, "1" );
			return { demo: true };
		}
		if ( answer ) {
			workspaceStorage.remove( DEMO_KEY );
			return {};
		}
		return workspaceStorage.get( DEMO_KEY ) ? { demo: true } : {};
	} catch {
		return answer?.demo === true && holdsNoAccount() ? { demo: true } : {};
	}
}

/** The server's list, or the last one this browser saw when the server cannot be read or wants a sign-in. */
export type LiveCatalogue = { sources: LiveSource[]; receivedOrder: string[]; demo?: boolean };

export async function loadLiveSources(): Promise<LiveCatalogue> {
	const stored   = _stored();
	const fallback = { sources: stored ?? [], receivedOrder: [] };
	try {
		const response      = await fetch( "/api/sources", {
			cache: "no-store",
			signal: AbortSignal.timeout( stored ? REFRESH_MS : FIRST_LOAD_MS ),
		} );
		// A server with accounts tells a visitor that it is a demo while it asks for a sign-in.
		const answer        = response.ok || response.status === 401 ? await response.json() : null;
		const demo          = _demo( answer ?? undefined );
		const value         = response.ok ? answer : null;
		const sources       = parseLiveSources( value?.sources );
		if ( !sources ) {
			return { ...fallback, ...demo };
		}
		_store( sources );
		// A cached source list never carries a promise about a newly changed receiver.
		const known         = new Set( [ FIRST_SOURCE_ID, ...sources.map( ( { id } ) => id ) ] );
		const receivedOrder = Array.isArray( value.receivedOrder )
			? value.receivedOrder.filter(
					( id: unknown ): id is string => typeof id === "string" && known.has( id )
				)
			: [];
		return { sources, receivedOrder, ...demo };
	} catch {
		return { ...fallback, ..._demo() };
	}
}
