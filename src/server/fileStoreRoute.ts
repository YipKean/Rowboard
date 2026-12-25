import "server-only";
import { authorize } from "./accounts/authorize";
import { dataDir, type FileStore } from "./fileStore";
import { jsonResponse, readJsonBody } from "./http";

async function _write(
	store: FileStore,
	dir: string,
	body: Record<string, unknown>,
	format: number,
	{ key, label }: { key: string; label: string }
) {
	if ( typeof body?.baseRevision !== "string" ) {
		return jsonResponse( { error: "Missing baseRevision." }, 400 );
	}
	try {
		const result = await store.write( dir, body.baseRevision, body[ key ], format );
		if ( result.ok ) {
			return jsonResponse( { revision: result.revision } );
		}
		if ( result.reason === "conflict" ) {
			return jsonResponse( { revision: result.revision, [ key ]: result.value }, 409 );
		}
		if ( result.reason === "outdated" ) {
			// 409 because older pages answer it by telling the person to reload, which updates them.
			return jsonResponse( { error: `${ label } need a newer dashboard.`, updateRequired: true }, 409 );
		}
		return jsonResponse( { error: `${ label }: the data is not valid.` }, 400 );
	} catch {
		return jsonResponse( { error: `${ label } could not be written.` }, 500 );
	}
}

/**
 * GET and PUT handlers for one file store. The value travels under `key`; `label` names it in errors.
 * `formatHeader` names the header that says which format of this data the page can read.
 */
export function fileStoreRoute(
	store: FileStore,
	{
		key,
		label,
		maxBytes,
		formatHeader,
	}: { key: string; label: string; maxBytes: number; formatHeader?: string }
) {
	async function GET( request: Request ) {
		const dir        = dataDir();
		if ( !dir ) {
			return jsonResponse( { enabled: false } );
		}
		const authorized = authorize( dir, request, "viewer" );
		if ( "response" in authorized ) {
			return authorized.response;
		}
		try {
			const { revision, value } = await store.read( dir );
			return jsonResponse( { enabled: true, revision, [ key ]: value } );
		} catch {
			return jsonResponse( { error: `${ label } could not be read.` }, 500 );
		}
	}

	async function PUT( request: Request ) {
		const dir           = dataDir();
		if ( !dir ) {
			return jsonResponse( { error: "Server storage is off." }, 404 );
		}
		const authorized    = authorize( dir, request, "editor" );
		if ( "response" in authorized ) {
			return authorized.response;
		}
		const parsed        = await readJsonBody( request, maxBytes, label );
		if ( "response" in parsed ) {
			return parsed.response;
		}
		// A slow upload can outlast the session, so check again before writing.
		const stillAllowed  = authorize( dir, request, "editor" );
		if ( "response" in stillAllowed ) {
			return stillAllowed.response;
		}
		// A second tab may switch accounts between a draft check and this request.
		const expectedScope = request.headers.get( "X-Workspace-Scope" );
		if ( expectedScope !== null && expectedScope !== stillAllowed.user.scope ) {
			return jsonResponse( { error: "Workspace account changed." }, 403 );
		}
		const format        = Number( ( formatHeader && request.headers.get( formatHeader ) ) || 1 );
		return _write( store, dir, parsed.body, format, { key, label } );
	}

	return { GET, PUT };
}
