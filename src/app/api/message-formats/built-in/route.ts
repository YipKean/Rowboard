import { authorize } from "@/server/accounts/authorize";
import { jsonResponse } from "@/server/http";
import { builtInReceiver } from "@/server/notifications/builtInReceiver";
import { builtInSets } from "@/server/notifications/builtInSets";
import { currentWorkspace } from "@/server/workspace";
export const dynamic = "force-dynamic";
/** The sets of formats from code. Empty without the built-in receiver, because only that one uses them. */
export async function GET( request: Request ) {
	const workspace  = currentWorkspace();
	const authorized = workspace && ( await authorize( workspace, request, "viewer" ) );
	return authorized && "response" in authorized
		? authorized.response
		: jsonResponse( { sets: builtInReceiver() ? builtInSets() : [] } );
}
