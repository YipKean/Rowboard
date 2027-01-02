import "server-only";
import { authorize, saveAuthorized } from "./accounts/authorize";
import { demoAnswer } from "./demoAnswer";
import type { DocumentStore } from "./documentStore";
import { jsonResponse, readJsonBody } from "./http";
import { currentWorkspace, type Workspace } from "./workspace";

async function _write(
	store: DocumentStore,
	workspace: Workspace,
	request: Request,
	body: Record<string, unknown>,
	format: number,
	{ key, label }: { key: string; label: string }
) {
	const baseRevision = body?.baseRevision;
	if ( typeof baseRevision !== "string" ) {
		return jsonResponse( { error: "Missing baseRevision." }, 400 );
	}
	try {
		const saved      = await saveAuthorized( workspace, request, "editor", ( documents ) =>
			store.write( documents, baseRevision, body[ key ], format )
		);
		if ( "response" in saved ) {
			return saved.response;
		}
		const { result } = saved;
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
	} catch ( error ) {
		console.error( `${ label } could not be written.`, error );
		return jsonResponse( { error: `${ label } could not be written.` }, 500 );
	}
}

/**
 * GET and PUT handlers for one document. The value travels under `key`; `label` names it in errors.
 * `formatHeader` names the header that says which format of this data the page can read.
 */
export function documentRoute(
	store: DocumentStore,
	{
		key,
		label,
		maxBytes,
		formatHeader,
	}: { key: string; label: string; maxBytes: number; formatHeader?: string }
) {
	async function GET( request: Request ) {
		const workspace  = currentWorkspace();
		if ( !workspace ) {
			return jsonResponse( { enabled: false, ...demoAnswer() } );
		}
		const authorized = await authorize( workspace, request, "viewer" );
		if ( "response" in authorized ) {
			return authorized.response;
		}
		try {
			const { revision, value } = await store.read( workspace.documents );
			const limit               = Math.min( maxBytes, workspace.maxRequestBytes );
			return jsonResponse( { enabled: true, revision, maxBytes: limit, [ key ]: value } );
		} catch {
			return jsonResponse( { error: `${ label } could not be read.` }, 500 );
		}
	}

	async function PUT( request: Request ) {
		const workspace  = currentWorkspace();
		if ( !workspace ) {
			return jsonResponse( { error: "Server storage is off." }, 404 );
		}
		const authorized = await authorize( workspace, request, "editor" );
		if ( "response" in authorized ) {
			return authorized.response;
		}
		const parsed     = await readJsonBody( request, Math.min( maxBytes, workspace.maxRequestBytes ), label );
		if ( "response" in parsed ) {
			return parsed.response;
		}
		const format     = Number( ( formatHeader && request.headers.get( formatHeader ) ) || 1 );
		return _write( store, workspace, request, parsed.body, format, { key, label } );
	}

	return { GET, PUT };
}
