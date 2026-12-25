import "server-only";
import { MAX_IMPORT_SNAPSHOT_BYTES } from "@/lib/datasets/importedSnapshot";
import { authorize } from "./accounts/authorize";
import { workspaceDatabase } from "./workspaceDatabase";
import { isDatasetId, listDatasets, readDataset, writeDataset } from "./datasetStore";
import { dataDir } from "./fileStore";
import { jsonResponse, readJsonBody } from "./http";

// The snapshot plus `{ "baseRevision": "…" }` around it.
export const MAX_DATASET_BODY_BYTES = MAX_IMPORT_SNAPSHOT_BYTES + 64 * 1024;

type DatasetContext = { params: Promise<{ datasetId: string }> };

function _failed( action: string, error: unknown ) {
	console.error( `Imported dataset could not be ${ action }.`, error );
	return jsonResponse( { error: `The imported dataset could not be ${ action }.` }, 500 );
}

/** `{ enabled, canWrite, datasets: [ { id, revision } ] }` for any member; only the owner may upload. */
export function listDatasetsGET( request: Request ) {
	const dir        = dataDir();
	if ( !dir ) {
		return jsonResponse( { enabled: false } );
	}
	const authorized = authorize( dir, request, "viewer" );
	if ( "response" in authorized ) {
		return authorized.response;
	}
	try {
		return jsonResponse( {
			enabled: true,
			canWrite: authorized.user.role === "owner",
			datasets: listDatasets( workspaceDatabase( dir ) ),
		} );
	} catch ( error ) {
		return _failed( "listed", error );
	}
}

/** `{ revision, snapshot }`, sending the stored text without parsing it again. */
export async function datasetGET( request: Request, { params }: DatasetContext ) {
	const dir           = dataDir();
	if ( !dir ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	const authorized    = authorize( dir, request, "viewer" );
	if ( "response" in authorized ) {
		return authorized.response;
	}
	const { datasetId } = await params;
	if ( !isDatasetId( datasetId ) ) {
		return jsonResponse( { error: "Unknown dataset." }, 404 );
	}
	try {
		const stored = readDataset( workspaceDatabase( dir ), datasetId );
		if ( !stored ) {
			return jsonResponse( { error: "Unknown dataset." }, 404 );
		}
		return new Response( `{"revision":${ JSON.stringify( stored.revision ) },"snapshot":${ stored.snapshot }}`, {
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
				"X-Content-Type-Options": "nosniff",
			},
		} );
	} catch ( error ) {
		return _failed( "read", error );
	}
}

/** `{ baseRevision, snapshot }` from the owner: "" creates, a revision replaces; a stale one gets 409. */
export async function datasetPUT( request: Request, { params }: DatasetContext ) {
	const dir           = dataDir();
	if ( !dir ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	const authorized    = authorize( dir, request, "owner" );
	if ( "response" in authorized ) {
		return authorized.response;
	}
	const { datasetId } = await params;
	if ( !isDatasetId( datasetId ) ) {
		return jsonResponse( { error: "Unknown dataset." }, 404 );
	}
	const parsed        = await readJsonBody( request, MAX_DATASET_BODY_BYTES, "Imported dataset" );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	if ( typeof parsed.body?.baseRevision !== "string" ) {
		return jsonResponse( { error: "Missing baseRevision." }, 400 );
	}
	// A slow upload can outlast the session, so check again before writing.
	const stillAllowed  = authorize( dir, request, "owner" );
	if ( "response" in stillAllowed ) {
		return stillAllowed.response;
	}
	try {
		const result = writeDataset(
			workspaceDatabase( dir ),
			datasetId,
			parsed.body.baseRevision,
			parsed.body.snapshot
		);
		if ( result.ok ) {
			return jsonResponse( { revision: result.revision } );
		}
		if ( result.reason === "conflict" ) {
			return jsonResponse( { revision: result.revision }, 409 );
		}
		return jsonResponse( { error: "Imported dataset: the data is not valid." }, 400 );
	} catch ( error ) {
		return _failed( "written", error );
	}
}
