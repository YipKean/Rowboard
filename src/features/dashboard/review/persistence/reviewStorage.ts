import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { withDemoCategories } from "@/lib/demo/spendingWorkspace";
import { workspaceStorage } from "@/lib/session/scopedStorage";
import { pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { emptyState, hashHex, restoreState, serializeState, type ReviewState } from "../model/reviewState";
import { readSetAsideReview, removeSetAsideReview, setReviewAside } from "./setAsideReviews";

// This browser's working copy. With server storage on, it is the last server version plus any
// edits made here that have not been uploaded yet.
export const reviewStorageKey = "general-data-dashboard.review.v1";
const revisionKey             = "general-data-dashboard.review-revision.v1";
const pendingKey              = "general-data-dashboard.review-pending.v1";
const attemptsKey             = "general-data-dashboard.review-attempts.v1";
// "0" protects an upload until its outcome is known. "1" means the edits were refused.
export const reviewRefusedKey = "general-data-dashboard.review-refused.v1";
const endpoint                = "/api/review";
const requestTimeoutMs        = 8000;

// The largest upload the server takes: what it said on the last read, or less once it refused one.
let maxUploadBytes = Infinity;

// signedOut and forbidden: the server wants a session, or the role cannot save. Edits stay pending here.
// tooLarge: the edits do not fit in an upload and stay pending. setAside: the server copy replaced edits it
// had refused, which are now a set-aside copy. kept: there was no room for that copy, so nothing was replaced.
export type ReviewSync =
	| "off"
	| "offline"
	| "signedOut"
	| "forbidden"
	| "invalid"
	| "failed"
	| "tooLarge"
	| "noSpace"
	| "kept"
	| "setAside"
	| "unchanged"
	| "pulled"
	| "pushed"
	| "replaced";

export function readReviewRaw() {
	return workspaceStorage.get( reviewStorageKey );
}

export function restoreReview( raw: string | null, datasets: DatasetDefinition[] ) {
	return withDemoCategories( raw ? restoreState( raw, datasets ) : emptyState(), datasets );
}

// Reuse the existing one-character pending flag when quota prevents a new key.
// "2" means these edits need recovery even if no refusal marker could be stored.
function _pendingFlag() {
	return workspaceStorage.get( pendingKey );
}

function _protectEdits() {
	if ( !_writeRefusalMarker( "1" ) ) {
		workspaceStorage.set( pendingKey, "2" );
	}
}

export function writeReview( state: ReviewState ) {
	const raw   = serializeState( state );
	const first = _pendingFlag() === null;
	if ( first ) {
		workspaceStorage.set( pendingKey, "1" );
	}
	try {
		workspaceStorage.set( reviewStorageKey, raw );
	} catch ( error ) {
		if ( first ) {
			workspaceStorage.remove( pendingKey );
		}
		throw error;
	}
	return raw;
}

export function writeReviewIfCurrent( expected: string | null, state: ReviewState ) {
	if ( readReviewRaw() !== expected ) {
		return { written: false } as const;
	}
	return { written: true, raw: writeReview( state ) } as const;
}

/** The size of edits still protected after an upload, or null. */
export function refusedReviewBytes() {
	return hasPendingReview() && ( _pendingFlag() === "2" || workspaceStorage.get( reviewRefusedKey ) === "1" )
		? _bytes( readReviewRaw() ?? "" )
		: null;
}

/** True when this browser has review edits the server does not have yet. */
export function hasPendingReview() {
	return _pending( workspaceStorage.get( revisionKey ) );
}

type DatasetCatalogue = () => DatasetDefinition[];

/** Uploads edits made here, or takes the server's copy when it changed. Server changes win over edits made here. */
export function syncReview( datasets: DatasetCatalogue = () => [] ) {
	return _locked( () => _sync( datasets ) );
}

/** Uploads edits made here. A copy that never reached the server gets a full sync instead. */
export function pushReview( datasets: DatasetCatalogue = () => [] ) {
	return _locked( async () => {
		if ( !_pending( workspaceStorage.get( revisionKey ) ) ) {
			return "unchanged";
		}
		const base = workspaceStorage.get( revisionKey );
		return base === null || workspaceStorage.get( attemptsKey ) ? _sync( datasets ) : _upload( base, datasets );
	} );
}

/** Drops only the working copy the user confirmed, and only after a successful server read. */
export function discardReviewEdits( expected: string | null, datasets: DatasetCatalogue = () => [] ) {
	function stillConfirmed() {
		return expected !== null && readReviewRaw() === expected && hasPendingReview();
	}
	return _locked( async (): Promise<ReviewSync | "changed"> => {
		if ( !stillConfirmed() ) {
			return "changed";
		}
		const server = await _readServer();
		if ( !stillConfirmed() ) {
			return "changed";
		}
		if ( typeof server === "string" ) {
			return server;
		}
		if ( server.revision ) {
			return _adopt( server.revision, server.review, false, datasets );
		}
		for ( const key of [ reviewStorageKey, revisionKey, attemptsKey, reviewRefusedKey, pendingKey ] ) {
			workspaceStorage.remove( key );
		}
		return "pulled";
	} );
}

/**
 * Makes a set-aside copy the edits of this browser again. They replace the server's copy once they fit in an
 * upload. Refused as `pending` while other edits wait here, because they would be lost. Throws, with
 * everything as it was, when the copy cannot be read or this browser has no room for it.
 */
export function restoreSetAsideReview( id: string, datasets: DatasetCatalogue = () => [] ) {
	return _locked( async () => {
		if ( hasPendingReview() ) {
			return "pending" as const;
		}
		const raw = readSetAsideReview( id );
		restoreState( raw, datasets() );
		// Marked first: a page that closes halfway leaves the copy, and at worst uploads what the server has.
		workspaceStorage.set( pendingKey, "1" );
		try {
			workspaceStorage.set( reviewRefusedKey, "1" );
			workspaceStorage.set( reviewStorageKey, raw );
		} catch ( error ) {
			workspaceStorage.remove( reviewRefusedKey );
			workspaceStorage.remove( pendingKey );
			throw error;
		}
		removeSetAsideReview( id );
		return "restored" as const;
	} );
}

// Tabs of one browser share the copy, so they take turns talking to the server.
async function _locked<Result>( run: () => Promise<Result> ): Promise<Result> {
	const locks = globalThis.navigator?.locks;
	return locks ? ( ( await locks.request( "general-data-dashboard.review-sync", run ) ) as Result ) : run();
}

// A copy saved before server storage existed counts as edits made here.
function _pending( base: string | null ) {
	const flag = _pendingFlag();
	return flag === "1" || flag === "2" || ( base === null && readReviewRaw() !== null );
}

// As the server counts it, which is not the length of the text.
function _bytes( text: string ) {
	return new TextEncoder().encode( text ).length;
}

function _uploadBody( revision: string, raw: string ) {
	return `{"baseRevision":${ JSON.stringify( revision ) },"review":${ raw }}`;
}

/** The server's copy, or why there is none. */
async function _readServer(): Promise<{ revision: string; review?: unknown } | ReviewSync> {
	let server: { enabled: boolean; revision?: string; review?: unknown; maxBytes?: unknown };
	try {
		const response = await fetch( endpoint, {
			cache: "no-store",
			signal: AbortSignal.timeout( requestTimeoutMs ),
		} );
		if ( response.status === 401 ) {
			return "signedOut";
		}
		if ( !response.ok ) {
			return "failed";
		}
		server         = await response.json();
	} catch {
		return "offline";
	}
	if ( server.enabled === false ) {
		return "off";
	}
	// A session may have appeared in another tab before this page has reloaded into its scope.
	const scope = pageWorkspaceScope();
	if ( scope.kind === "unknown" || scope.kind === "signedOut" ) {
		return "signedOut";
	}
	if ( server.enabled !== true || typeof server.revision !== "string" ) {
		return "invalid";
	}
	if ( typeof server.maxBytes === "number" ) {
		maxUploadBytes = Math.min( maxUploadBytes, server.maxBytes );
	}
	return { revision: server.revision, review: server.review };
}

async function _sync( datasets: DatasetCatalogue ): Promise<ReviewSync> {
	const server   = await _readServer();
	if ( typeof server === "string" ) {
		return server;
	}
	const revision = server.revision;
	const base     = workspaceStorage.get( revisionKey );
	if ( !revision ) {
		return readReviewRaw() === null ? "unchanged" : _upload( "", datasets );
	}
	if ( base === revision ) {
		return _pending( base ) ? _upload( revision, datasets ) : "unchanged";
	}
	if ( _wasUploaded( server.review ) ) {
		_acknowledge( revision );
		return _upload( revision, datasets );
	}
	return _adopt( revision, server.review, _pending( base ), datasets );
}

// Track ambiguous PUTs across reloads without duplicating a potentially large review document.
// More than one may be outstanding if the connection drops again before a retry is acknowledged.
function _wasUploaded( review: unknown ) {
	const attempts = workspaceStorage.get( attemptsKey );
	return !!attempts && !!review && attempts.split( "," ).includes( hashHex( JSON.stringify( review ) ) );
}

function _acknowledge( revision: string ) {
	workspaceStorage.set( revisionKey, revision );
	workspaceStorage.remove( attemptsKey );
}

async function _upload( base: string, datasets: DatasetCatalogue ): Promise<ReviewSync> {
	const scope  = pageWorkspaceScope();
	if ( scope.kind === "unknown" || scope.kind === "signedOut" ) {
		return "signedOut";
	}
	let revision = base;
	for ( ;; ) {
		const raw         = readReviewRaw();
		if ( raw === null ) {
			return "unchanged";
		}
		const body        = _uploadBody( revision, raw );
		const bytes       = _bytes( body );
		// Reserve protection before sending, while there is room for it. An HTTP refusal can
		// arrive after another tab has filled storage, or immediately before this page reloads.
		const reserved    = workspaceStorage.get( reviewRefusedKey ) === null;
		if ( reserved && !_writeRefusalMarker( "0" ) ) {
			workspaceStorage.set( pendingKey, "2" );
			return "noSpace";
		}
		if ( bytes > maxUploadBytes ) {
			_protectEdits();
			return "tooLarge";
		}
		const fingerprint = hashHex( raw );
		const attempts    = new Set( workspaceStorage.get( attemptsKey )?.split( "," ) );
		const sentBefore  = attempts.has( fingerprint );
		attempts.add( fingerprint );
		try {
			workspaceStorage.set( attemptsKey, [ ...attempts ].join( "," ) );
		} catch {
			_protectEdits();
			return "noSpace";
		}
		let response: Response;
		try {
			response = await fetch( endpoint, {
				method: "PUT",
				signal: AbortSignal.timeout( requestTimeoutMs ),
				headers: {
					"Content-Type": "application/json",
					...( scope.kind === "account" ? { "X-Workspace-Scope": scope.scope } : {} ),
				},
				body,
			} );
		} catch {
			if ( reserved ) {
				workspaceStorage.remove( reviewRefusedKey );
			}
			return "offline";
		}
		if ( response.status === 413 || response.status === 400 ) {
			// Keep the reservation if the refusal marker cannot be updated.
			_protectEdits();
			_forgetAttempt( fingerprint, sentBefore );
			if ( response.status === 413 ) {
				maxUploadBytes = Math.min( maxUploadBytes, bytes - 1 );
				return "tooLarge";
			}
			return "failed";
		}
		if ( reserved ) {
			workspaceStorage.remove( reviewRefusedKey );
		}
		if ( response.status === 404 ) {
			workspaceStorage.remove( attemptsKey );
			return "off";
		}
		if ( response.status === 401 || response.status === 403 ) {
			// Refused before anything was written, so this attempt is not one that may have landed.
			_forgetAttempt( fingerprint, sentBefore );
			return response.status === 401 ? "signedOut" : "forbidden";
		}
		if ( response.status === 409 ) {
			const current = ( await response.json() ) as { revision: string; review: unknown };
			if ( current.revision && !_wasUploaded( current.review ) ) {
				return _adopt( current.revision, current.review, true, datasets );
			}
			revision      = current.revision;
			_acknowledge( revision );
			continue;
		}
		if ( !response.ok ) {
			return "failed";
		}
		revision          = ( ( await response.json() ) as { revision: string } ).revision;
		_acknowledge( revision );
		// An edit made while uploading goes up in the next round.
		if ( readReviewRaw() === raw ) {
			workspaceStorage.remove( reviewRefusedKey );
			workspaceStorage.remove( pendingKey );
			return "pushed";
		}
	}
}

function _writeRefusalMarker( value: "0" | "1" ) {
	try {
		workspaceStorage.set( reviewRefusedKey, value );
		return workspaceStorage.get( reviewRefusedKey ) === value;
	} catch {
		return false;
	}
}

function _forgetAttempt( fingerprint: string, sentBefore: boolean ) {
	if ( sentBefore ) {
		return;
	}
	const rest = ( workspaceStorage.get( attemptsKey )?.split( "," ) ?? [] ).filter( ( item ) => item !== fingerprint );
	if ( rest.length ) {
		workspaceStorage.set( attemptsKey, rest.join( "," ) );
	} else {
		workspaceStorage.remove( attemptsKey );
	}
}

function _adopt(
	revision: string,
	review: unknown,
	replacesEdits: boolean,
	datasets: DatasetCatalogue
): ReviewSync {
	const raw     = JSON.stringify( review );
	try {
		restoreState( raw, datasets() );
	} catch {
		return "invalid";
	}
	const local   = replacesEdits ? readReviewRaw() : null;
	const refused = local !== null && _needsRecovery( local );
	if ( refused ) {
		let id = "";
		try {
			id = setReviewAside( local );
			workspaceStorage.set( reviewStorageKey, raw );
		} catch {
			if ( id ) {
				removeSetAsideReview( id );
			}
			_protectEdits();
			return "kept";
		}
	} else {
		workspaceStorage.set( reviewStorageKey, raw );
	}
	workspaceStorage.remove( attemptsKey );
	workspaceStorage.set( revisionKey, revision );
	workspaceStorage.remove( reviewRefusedKey );
	workspaceStorage.remove( pendingKey );
	if ( refused ) {
		return "setAside";
	}
	return replacesEdits ? "replaced" : "pulled";
}

function _needsRecovery( raw: string ) {
	const base = workspaceStorage.get( revisionKey ) ?? "";
	return (
		_pendingFlag() === "2" ||
		workspaceStorage.get( reviewRefusedKey ) !== null ||
		_bytes( _uploadBody( base, raw ) ) > maxUploadBytes
	);
}
