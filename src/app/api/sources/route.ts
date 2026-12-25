import { authorize } from "@/server/accounts/authorize";
import { dataDir } from "@/server/fileStore";
import { jsonResponse } from "@/server/http";
import { liveSources } from "@/server/liveSources";
export const dynamic = "force-dynamic";
export function GET( request: Request ) {
	const dir        = dataDir();
	const authorized = dir ? authorize( dir, request, "viewer" ) : null;
	return authorized && "response" in authorized
		? authorized.response
		: jsonResponse( { sources: liveSources() } );
}
