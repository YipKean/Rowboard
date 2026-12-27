import {
	isMappingDatasetId,
	MAX_MAPPING_BYTES,
	parseMappingFields,
} from "@/lib/datasets/fieldMappingDocument";
import { authorize, saveAuthorized } from "@/server/accounts/authorize";
import { documentRoute } from "@/server/documentRoute";
import { jsonResponse, readJsonBody } from "@/server/http";
import { mergeSourceFields, sourceFieldStore } from "@/server/sourceFieldStore";
import { currentWorkspace } from "@/server/workspace";

const label = "Source fields";
const route = documentRoute( sourceFieldStore, { key: "mappings", label, maxBytes: MAX_MAPPING_BYTES } );

export const GET = route.GET;

// Adds newly discovered fields; the stored entry wins on a shared id. There is no PUT:
// a browser can only add, never replace what other browsers published.
export async function POST( request: Request ) {
	const workspace  = currentWorkspace();
	if ( !workspace ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	const authorized = await authorize( workspace, request, "viewer" );
	if ( "response" in authorized ) {
		return authorized.response;
	}
	const parsed     = await readJsonBody( request, MAX_MAPPING_BYTES, label );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	const datasetId  = parsed.body?.datasetId;
	const fields     = parseMappingFields( parsed.body?.fields );
	if ( !isMappingDatasetId( datasetId ) || !fields ) {
		return jsonResponse( { error: `${ label }: the data is not valid.` }, 400 );
	}
	try {
		const saved      = await saveAuthorized( workspace, request, "viewer", ( documents ) =>
			mergeSourceFields( documents, datasetId, fields )
		);
		if ( "response" in saved ) {
			return saved.response;
		}
		const { result } = saved;
		if ( result.ok ) {
			return jsonResponse( { revision: result.revision, mappings: result.value } );
		}
		return jsonResponse(
			{ error: `${ label }: ${ result.reason === "invalid" ? "the data is not valid." : "try again." }` },
			result.reason === "invalid" ? 400 : 409
		);
	} catch ( error ) {
		console.error( `${ label } could not be written.`, error );
		return jsonResponse( { error: `${ label } could not be written.` }, 500 );
	}
}
