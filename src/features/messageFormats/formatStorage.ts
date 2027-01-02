import { EMPTY_FORMATS, parseFormatDocument, type FormatDocument } from "@/lib/messageFormats/document";
import type { Change, ChangeProblem } from "@/lib/messageFormats/changes";
import { workspaceStorage } from "@/lib/session/scopedStorage";
import { pageWorkspaceScope, scopeIsCurrent } from "@/lib/session/workspaceScope";

// The server keeps the formats when it has storage. This browser then holds a copy, so records are
// still read the same way while the server cannot be reached. Without storage, this browser's is the only one.
const LOCAL_KEY       = "general-data-dashboard.message-formats.v1";
const SERVER_COPY_KEY = "general-data-dashboard.message-formats-server.v1";
const endpoint        = "/api/message-formats";
const REQUEST_MS      = 8000;
const MAX_TRIES       = 4;

/** Why the formats can be read but not changed now. */
export type ReadOnlyReason = "offline" | "signedOut" | "update";

export type LoadedFormats = {
	place: "server" | "browser";
	document: FormatDocument;
	revision: string;
	readOnly: ReadOnlyReason | null;
	/** Set on a demo, for a visitor without an account. */
	demo?: true;
};

export type SaveProblem =
	ChangeProblem | "network" | "signedOut" | "forbidden" | "update" | "failed" | "storage";
export type SaveResult  = { ok: true; loaded: LoadedFormats } | { ok: false; problem: SaveProblem };

function _stored( key: string ) {
	try {
		const text = workspaceStorage.get( key );
		return text ? parseFormatDocument( JSON.parse( text ) ) : null;
	} catch {
		return null;
	}
}

function _keepCopy( document: FormatDocument ) {
	try {
		workspaceStorage.set( SERVER_COPY_KEY, JSON.stringify( document ) );
	} catch {
		// Only reading while the server is away loses by this.
	}
}

function _serverCopy( readOnly: ReadOnlyReason ): LoadedFormats {
	return { place: "server", document: _stored( SERVER_COPY_KEY ) ?? EMPTY_FORMATS, revision: "", readOnly };
}

function _browserFormats(): LoadedFormats {
	let text: string | null = null;
	try {
		text = workspaceStorage.get( LOCAL_KEY );
	} catch {
		// Reading again before a save tells whether this browser can store them.
	}
	const document          = _stored( LOCAL_KEY );
	return {
		place: "browser",
		document: document ?? EMPTY_FORMATS,
		revision: "",
		readOnly: text && !document ? "update" : null,
	};
}

function _fromServer( body: { revision?: unknown; formats?: unknown } ): LoadedFormats {
	const revision = typeof body.revision === "string" ? body.revision : "";
	if ( body.formats === null || body.formats === undefined ) {
		return { place: "server", document: EMPTY_FORMATS, revision, readOnly: null };
	}
	const document = parseFormatDocument( body.formats );
	if ( !document ) {
		return _serverCopy( "update" );
	}
	_keepCopy( document );
	return { place: "server", document, revision, readOnly: null };
}

async function _isDemo( response: Response ) {
	const body = await response.json().catch( () => null );
	return body?.demo === true;
}

export async function loadFormats(): Promise<LoadedFormats> {
	try {
		const response = await fetch( endpoint, {
			cache: "no-store",
			signal: AbortSignal.timeout( REQUEST_MS ),
		} );
		if ( response.status === 401 ) {
			// On a demo, a visitor's formats stay in this browser. An account whose session ended keeps its own copy.
			const visitor = ( await _isDemo( response ) ) && pageWorkspaceScope().kind === "signedOut";
			return visitor ? { ..._browserFormats(), demo: true } : _serverCopy( "signedOut" );
		}
		if ( !response.ok ) {
			return _serverCopy( "offline" );
		}
		const body     = await response.json();
		if ( body?.enabled !== false ) {
			return _fromServer( body );
		}
		return body.demo === true ? { ..._browserFormats(), demo: true } : _browserFormats();
	} catch {
		// A browser that never saw the server keep formats may be the one place that has them.
		const local = _browserFormats();
		if ( local.document !== EMPTY_FORMATS && pageWorkspaceScope().kind === "signedOut" ) {
			// A demo visitor's formats keep reading. Only the server's answer makes them editable.
			return { ...local, readOnly: local.readOnly ?? "offline" };
		}
		return local.document === EMPTY_FORMATS || pageWorkspaceScope().kind !== "device"
			? _serverCopy( "offline" )
			: local;
	}
}

function _saveInBrowser( change: Change, demo?: true ): SaveResult {
	// Read again, because another tab may have saved since.
	const current = _browserFormats();
	if ( current.readOnly ) {
		return { ok: false, problem: "update" };
	}
	const next    = change( current.document );
	if ( typeof next === "string" ) {
		return { ok: false, problem: next };
	}
	try {
		const serialized = JSON.stringify( next );
		if ( !parseFormatDocument( JSON.parse( serialized ) ) ) {
			return { ok: false, problem: "failed" };
		}
		workspaceStorage.set( LOCAL_KEY, serialized );
	} catch {
		return { ok: false, problem: "storage" };
	}
	return { ok: true, loaded: { ...current, document: next, ...( demo && { demo } ) } };
}

type Attempt = SaveResult | { ok: false; newer: LoadedFormats };

function _refused( status: number ): SaveResult {
	const problems: Record<number, SaveProblem> = { 401: "signedOut", 403: "forbidden" };
	return { ok: false, problem: problems[ status ] ?? "failed" };
}

async function _put( loaded: LoadedFormats, next: FormatDocument ): Promise<Attempt> {
	const scope    = pageWorkspaceScope();
	const response = await fetch( endpoint, {
		method: "PUT",
		headers: {
			"Content-Type": "application/json",
			...( scope.kind === "account" ? { "X-Workspace-Scope": scope.scope } : {} ),
		},
		body: JSON.stringify( { baseRevision: loaded.revision, formats: next } ),
		signal: AbortSignal.timeout( REQUEST_MS ),
	} );
	if ( response.status !== 409 && !response.ok ) {
		return _refused( response.status );
	}
	const body     = await response.json();
	if ( response.ok ) {
		_keepCopy( next );
		return { ok: true, loaded: { ...loaded, document: next, revision: String( body.revision ) } };
	}
	if ( body.updateRequired ) {
		return { ok: false, problem: "update" };
	}
	return { ok: false, newer: _fromServer( body ) };
}

/** Makes one change and stores it. When another device saved first, the change is made on its copy. */
export async function saveFormats( loaded: LoadedFormats, change: Change ): Promise<SaveResult> {
	if ( loaded.place === "browser" ) {
		return _saveInBrowser( change, loaded.demo );
	}
	if ( !scopeIsCurrent() ) {
		return { ok: false, problem: "signedOut" };
	}
	let from = loaded;
	try {
		for ( let attempt = 0; attempt < MAX_TRIES; attempt++ ) {
			const next   = change( from.document );
			if ( typeof next === "string" ) {
				return { ok: false, problem: next };
			}
			const result = await _put( from, next );
			if ( !( "newer" in result ) ) {
				return result;
			}
			if ( result.newer.readOnly ) {
				return { ok: false, problem: "update" };
			}
			from         = result.newer;
		}
		return { ok: false, problem: "failed" };
	} catch {
		return { ok: false, problem: "network" };
	}
}

/** True when `event` says that another tab changed this browser's own formats. */
export function isFormatsEvent( event: StorageEvent ) {
	return event.key?.startsWith( LOCAL_KEY ) ?? false;
}
