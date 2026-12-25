import "server-only";
import { parseDashboardConfig, serializeDashboardConfig } from "@/lib/dashboard/contracts";
import { viewFormatOf } from "@/lib/dashboard/viewFormat";
import { createDocumentStore } from "./documentStore";

export const MAX_VIEW_STORE_BYTES = 1_000_000;

function _serialize( raw: unknown ) {
	const config = parseDashboardConfig( raw );
	if ( !config ) {
		return "";
	}
	try {
		return serializeDashboardConfig( config );
	} catch {
		return "";
	}
}

// Views this server cannot read are never replaced, so a build that is too old leaves them as they are.
function _replaceable( current: unknown, format: number ) {
	const config = parseDashboardConfig( current );
	return !!config && format >= viewFormatOf( config );
}

export const viewStore = createDocumentStore( "views", _serialize, _replaceable );
