import "server-only";
import { receiverRead } from "@/server/receiverClient";
import { readCredential } from "@/server/sourceCredential";
import { isAppPage, isReceiptItem, isReceiptPage } from "../contracts";
function failure( status: number, code: string, message: string ) {
	return Response.json( { code, message }, { status, headers: { "Cache-Control": "no-store" } } );
}
const REFUSED = "Dashboard token was rejected.";
async function _credential( request: Request, source: string | null ) {
	try {
		const credential = await readCredential( request, source );
		if ( credential === "refused" ) {
			return failure( 401, "receiver_401", REFUSED );
		}
		// The browser reads "unauthorized" as no token, and keeps what it saved from this source.
		return credential ?? failure( 401, "unauthorized", "Enter your dashboard token." );
	} catch ( error ) {
		console.error( "The remembered source token could not be read.", error );
		return failure( 503, "unavailable", "The remembered token could not be read." );
	}
}
function _receiverPath( kind: "list" | "apps" | "detail", params: URLSearchParams, receiptId?: string ) {
	if ( kind === "apps" ) {
		return "/api/notification-apps";
	}
	if ( kind === "detail" ) {
		return `/api/notifications/${ receiptId }`;
	}
	return `/api/notifications?${ params }`;
}
function _isValidReceiverBody( kind: "list" | "apps" | "detail", data: unknown ) {
	if ( kind === "apps" ) {
		return isAppPage( data );
	}
	return kind === "detail" ? isReceiptItem( data ) : isReceiptPage( data );
}
export async function readNotifications(
	request: Request,
	kind: "list" | "apps" | "detail",
	receiptId?: string
) {
	const params     = new URL( request.url ).searchParams;
	// The browser names a source; only the server knows its address.
	const source     = params.get( "source" );
	const credential = await _credential( request, source );
	if ( credential instanceof Response ) {
		return credential;
	}
	if (
		[ ...params.keys() ].some(
			( key ) =>
				![ "source", "limit", "before", "packageName" ].includes( key ) || params.getAll( key ).length !== 1
		) ||
		( params.get( "before" )?.length || 0 ) > 256 ||
		( params.get( "packageName" )?.length || 0 ) > 255
	) {
		return failure( 400, "invalid_query", "Invalid query." );
	}
	if (
		params.has( "limit" ) &&
		( !/^\d+$/.test( params.get( "limit" )! ) ||
			Number( params.get( "limit" ) ) < 1 ||
			Number( params.get( "limit" ) ) > 100 )
	) {
		return failure( 400, "invalid_query", "Invalid query." );
	}
	if ( kind === "detail" && !/^[a-f0-9-]{36}$/.test( receiptId || "" ) ) {
		return failure( 400, "invalid_receipt", "Invalid receipt." );
	}
	params.delete( "source" );
	const path       = _receiverPath( kind, params, receiptId );
	try {
		const response      = await receiverRead( source, path, credential.authorization, request.signal );
		if ( !response ) {
			return failure( 400, "unknown_source", "This source is not set up on the server." );
		}
		if ( !response.ok ) {
			const status  = [ 400, 401, 403, 404, 503 ].includes( response.status ) ? response.status : 502;
			const refused = status === 401 || status === 403;
			if ( refused ) {
				await credential.refused();
			}
			return failure(
				status,
				`receiver_${ status }`,
				refused
					? REFUSED
					: status === 404
						? "Notification not found."
						: "Receiver unavailable or request rejected."
			);
		}
		const data: unknown = await response.json();
		const valid         = _isValidReceiverBody( kind, data );
		if ( !valid ) {
			return failure( 502, "invalid_response", "Receiver returned an invalid response." );
		}
		return Response.json( data, { headers: { "Cache-Control": "no-store" } } );
	} catch ( error ) {
		if ( error instanceof SyntaxError ) {
			return failure( 502, "invalid_response", "Receiver returned an invalid response." );
		}
		const timeout = error instanceof Error && error.name === "TimeoutError";
		return failure(
			timeout ? 504 : 503,
			timeout ? "timeout" : "unavailable",
			timeout ? "Receiver took too long to respond." : "Cannot reach the receiver."
		);
	}
}
