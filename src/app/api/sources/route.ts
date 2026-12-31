import { authorize } from "@/server/accounts/authorize";
import { jsonResponse } from "@/server/http";
import { FIRST_SOURCE_ID } from "@/lib/datasets/liveSources";
import { isBuiltInSource } from "@/server/notifications/builtInReceiver";
import { liveSources } from "@/server/liveSources";
import { currentWorkspace } from "@/server/workspace";
export const dynamic = "force-dynamic";
export async function GET( request: Request ) {
	const workspace     = currentWorkspace();
	const authorized    = workspace && ( await authorize( workspace, request, "viewer" ) );
	if ( authorized && "response" in authorized ) {
		return authorized.response;
	}
	const sources       = liveSources();
	const receivedOrder = sources.filter( ( { id } ) => isBuiltInSource( id ) ).map( ( { id } ) => id );
	if ( isBuiltInSource( null ) ) {
		receivedOrder.push( FIRST_SOURCE_ID );
	}
	return jsonResponse( receivedOrder.length ? { sources, receivedOrder } : { sources } );
}
