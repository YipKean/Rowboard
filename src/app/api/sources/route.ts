import { authorize } from "@/server/accounts/authorize";
import { jsonResponse } from "@/server/http";
import { liveSources } from "@/server/liveSources";
import { currentWorkspace } from "@/server/workspace";
export const dynamic = "force-dynamic";
export async function GET( request: Request ) {
	const workspace  = currentWorkspace();
	const authorized = workspace && ( await authorize( workspace, request, "viewer" ) );
	return authorized && "response" in authorized
		? authorized.response
		: jsonResponse( { sources: liveSources() } );
}
