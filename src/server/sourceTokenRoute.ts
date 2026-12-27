import "server-only";
import { FIRST_SOURCE_ID, isLiveSourceId } from "@/lib/datasets/liveSources";
import { WORKSPACE_SCOPE_HEADER } from "@/lib/session/workspaceScope";
import { authorize, sessionToken } from "./accounts/authorize";
import { jsonResponse, readJsonBody } from "./http";
import { tokenSource, tokenSources } from "./receiverClient";
import { currentWorkspace, type Workspace } from "./workspace";

const MAX_BODY_BYTES = 8 * 1024;
// What a header can carry, so a token that was saved can also be sent.
const TOKEN          = /^[\x21-\x7e][\x20-\x7e]{0,4095}$/;

function _failed( action: string, error: unknown ) {
	console.error( `Remembered source tokens could not be ${ action }.`, error );
	return jsonResponse( { error: `The remembered token could not be ${ action }.` }, 500 );
}

// Any member may keep a token of their own; nobody else's sign-in can use it. The scope says which
// account the page belongs to, because another tab may have signed in as someone else.
async function _member( workspace: Workspace, request: Request ) {
	const authorized = await authorize( workspace, request, "viewer" );
	if ( "response" in authorized ) {
		return authorized;
	}
	const session    = sessionToken( request );
	if ( !session || request.headers.get( WORKSPACE_SCOPE_HEADER ) !== authorized.user.scope ) {
		return { response: jsonResponse( { error: "Workspace account changed." }, 403 ) };
	}
	return { session };
}

/** The source and token in a request body, or null when one is missing or cannot be used. */
function _sent( body: Record<string, unknown> | null | undefined ) {
	const { sourceId, token } = body ?? {};
	return typeof sourceId === "string" && typeof token === "string" && TOKEN.test( token )
		? { sourceId, token }
		: null;
}

async function _save(
	workspace: Workspace,
	session: string,
	{ sourceId, token }: { sourceId: string; token: string }
) {
	try {
		const source = tokenSource( sourceId );
		if ( !source ) {
			return jsonResponse( { error: "This source is not set up on the server." }, 400 );
		}
		return ( await workspace.sourceTokens.remember( session, source, token ) )
			? jsonResponse( { ok: true } )
			: jsonResponse( { error: "Sign in to use the workspace.", signedIn: false }, 401 );
	} catch ( error ) {
		return _failed( "saved", error );
	}
}

/** Lists the sources with usable and refused tokens for this sign-in. Never returns a token. */
export async function sourceTokensGET( request: Request ) {
	const workspace = currentWorkspace();
	if ( !workspace ) {
		return jsonResponse( { enabled: false } );
	}
	const member    = await _member( workspace, request );
	if ( "response" in member ) {
		return member.response;
	}
	try {
		const status = await workspace.sourceTokens.status( member.session, tokenSources() );
		return jsonResponse( { enabled: true, ...status } );
	} catch ( error ) {
		return _failed( "listed", error );
	}
}

/** `{ sourceId, token }` keeps a token until this sign-in ends. */
export async function sourceTokensPUT( request: Request ) {
	const workspace    = currentWorkspace();
	if ( !workspace ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	const member       = await _member( workspace, request );
	if ( "response" in member ) {
		return member.response;
	}
	const parsed       = await readJsonBody( request, MAX_BODY_BYTES, "Source token" );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	const sent         = _sent( parsed.body );
	if ( !sent ) {
		return jsonResponse( { error: "Send a sourceId and a token." }, 400 );
	}
	// A slow upload can outlast the session, so check again before writing.
	const stillAllowed = await _member( workspace, request );
	return "response" in stillAllowed ? stillAllowed.response : _save( workspace, stillAllowed.session, sent );
}

/** Forgets the token for `?source=<id>`. Forgetting one that is not there is not an error. */
export async function sourceTokensDELETE( request: Request ) {
	const workspace = currentWorkspace();
	if ( !workspace ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	const member    = await _member( workspace, request );
	if ( "response" in member ) {
		return member.response;
	}
	const sourceId  = new URL( request.url ).searchParams.get( "source" );
	if ( !sourceId || ( sourceId !== FIRST_SOURCE_ID && !isLiveSourceId( sourceId ) ) ) {
		return jsonResponse( { error: "Name a source." }, 400 );
	}
	try {
		await workspace.sourceTokens.forget( member.session, sourceId );
		return jsonResponse( { ok: true } );
	} catch ( error ) {
		return _failed( "removed", error );
	}
}
