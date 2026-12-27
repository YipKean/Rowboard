import "server-only";
import { WORKSPACE_SCOPE_HEADER } from "@/lib/session/workspaceScope";
import { authorize, sessionToken } from "./accounts/authorize";
import { tokenSource } from "./receiverClient";
import { currentWorkspace } from "./workspace";

/** `authorization` goes to the source. Call `refused` when the source turns it down. */
export type ReadCredential = { authorization: string; refused: () => Promise<void> };

/**
 * What a read sends to its source: the token in the request, or else the one remembered for its
 * sign-in. "refused" when the source already turned the remembered one down, null when there is none.
 */
export async function readCredential(
	request: Request,
	sourceId: string | null
): Promise<ReadCredential | "refused" | null> {
	const authorization = request.headers.get( "authorization" );
	if ( authorization !== null ) {
		return /^Bearer \S.{0,4095}$/.test( authorization ) ? { authorization, refused: async () => {} } : null;
	}
	return _remembered( request, sourceId );
}

async function _remembered( request: Request, sourceId: string | null ) {
	const workspace  = currentWorkspace();
	const scope      = request.headers.get( WORKSPACE_SCOPE_HEADER );
	if ( !workspace || !scope ) {
		return null;
	}
	const authorized = await authorize( workspace, request, "viewer" );
	if ( "response" in authorized ) {
		if ( authorized.response.status === 500 ) {
			throw new Error( "The session could not be checked." );
		}
		return null;
	}
	// The cookie may belong to an account that signed in from another tab since this page opened.
	const session    = sessionToken( request );
	const source     = tokenSource( sourceId );
	if ( authorized.user.scope !== scope || !session || !source ) {
		return null;
	}
	const found      = await workspace.sourceTokens.find( session, source );
	if ( !found || found === "refused" ) {
		return found;
	}
	return {
		authorization: `Bearer ${ found.token }`,
		refused: () => workspace.sourceTokens.refuse( session, source.id, found.sealed ),
	};
}
