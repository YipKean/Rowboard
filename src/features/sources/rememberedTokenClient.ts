import { pageWorkspaceScope, scopeHeader } from "@/lib/session/workspaceScope";

export type RememberResult = "saved" | "signedOut" | "failed";
type RememberedSources     = { sources: string[]; refused: string[] };

const endpoint   = "/api/source-tokens";
const REQUEST_MS = 8000;

function _send( init: RequestInit = {}, query = "" ) {
	return fetch( `${ endpoint }${ query }`, {
		...init,
		headers: { ...scopeHeader(), ...init.headers },
		cache: "no-store",
		signal: AbortSignal.timeout( REQUEST_MS ),
	} );
}

function _isIdList( value: unknown ): value is string[] {
	return Array.isArray( value ) && value.every( ( id ) => typeof id === "string" );
}

/**
 * The sources the server remembers a token for, "off" when it cannot remember any for this page, or
 * null when it could not be asked.
 */
export async function listRememberedSources(): Promise<RememberedSources | "off" | null> {
	if ( pageWorkspaceScope().kind !== "account" ) {
		return "off";
	}
	try {
		const response         = await _send();
		if ( response.status === 401 || response.status === 403 ) {
			return "off";
		}
		const body             = response.ok ? await response.json() : null;
		if ( body?.enabled === false ) {
			return "off";
		}
		const { refused = [] } = body ?? {};
		return _isIdList( body?.sources ) && _isIdList( refused ) ? { sources: body.sources, refused } : null;
	} catch {
		return null;
	}
}

/** "failed" can also mean that the server saved the token and its answer was lost. */
export async function rememberSourceToken( sourceId: string, token: string ): Promise<RememberResult> {
	try {
		const response = await _send( {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify( { sourceId, token } ),
		} );
		if ( response.ok ) {
			return "saved";
		}
		return response.status === 401 || response.status === 403 ? "signedOut" : "failed";
	} catch {
		return "failed";
	}
}

/** True once the server holds no token for this source. An ended sign-in already took it away. */
export async function forgetSourceToken( sourceId: string ): Promise<boolean> {
	try {
		const response = await _send( { method: "DELETE" }, `?source=${ encodeURIComponent( sourceId ) }` );
		return response.ok || response.status === 401;
	} catch {
		return false;
	}
}
