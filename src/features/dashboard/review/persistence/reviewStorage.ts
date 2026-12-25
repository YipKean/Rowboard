import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { workspaceStorage } from "@/lib/session/scopedStorage";
import { pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { emptyState, hashHex, restoreState, serializeState, type ReviewState } from "../model/reviewState";

// This browser's working copy. With server storage on, it is the last server version plus any
// edits made here that have not been uploaded yet.
export const reviewStorageKey = "general-data-dashboard.review.v1";
const revisionKey             = "general-data-dashboard.review-revision.v1";
const pendingKey              = "general-data-dashboard.review-pending.v1";
const attemptsKey             = "general-data-dashboard.review-attempts.v1";
const endpoint                = "/api/review";
const requestTimeoutMs        = 8000;

// signedOut and forbidden: the server wants a session, or the role cannot save. Edits stay pending here.
export type ReviewSync =
	| "off"
	| "offline"
	| "signedOut"
	| "forbidden"
	| "invalid"
	| "failed"
	| "unchanged"
	| "pulled"
	| "pushed"
	| "replaced";

export function readReviewRaw() {
	return workspaceStorage.get( reviewStorageKey );
}

export function restoreReview( raw: string | null, datasets: DatasetDefinition[] ) {
	return raw ? restoreState( raw, datasets ) : emptyState();
}

export function writeReview( state: ReviewState ) {
	const raw = serializeState( state );
	workspaceStorage.set( reviewStorageKey, raw );
	workspaceStorage.set( pendingKey, "1" );
	return raw;
}

export function writeReviewIfCurrent( expected: string | null, state: ReviewState ) {
	if ( readReviewRaw() !== expected ) {
		return { written: false } as const;
	}
	return { written: true, raw: writeReview( state ) } as const;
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
		if ( workspaceStorage.get( pendingKey ) !== "1" ) {
			return "unchanged";
		}
		const base = workspaceStorage.get( revisionKey );
		return base === null || workspaceStorage.get( attemptsKey ) ? _sync( datasets ) : _upload( base, datasets );
	} );
}

// Tabs of one browser share the copy, so they take turns talking to the server.
async function _locked( run: () => Promise<ReviewSync> ): Promise<ReviewSync> {
	const locks = globalThis.navigator?.locks;
	return locks ? await locks.request( "general-data-dashboard.review-sync", run ) : run();
}

// A copy saved before server storage existed counts as edits made here.
function _pending( base: string | null ) {
	return workspaceStorage.get( pendingKey ) === "1" || ( base === null && readReviewRaw() !== null );
}

async function _sync( datasets: DatasetCatalogue ): Promise<ReviewSync> {
	let server: { enabled: boolean; revision?: string; review?: unknown };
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
	const scope    = pageWorkspaceScope();
	if ( scope.kind === "unknown" || scope.kind === "signedOut" ) {
		return "signedOut";
	}
	if ( server.enabled !== true || typeof server.revision !== "string" ) {
		return "invalid";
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
		const fingerprint = hashHex( raw );
		const attempts    = new Set( workspaceStorage.get( attemptsKey )?.split( "," ) );
		const sentBefore  = attempts.has( fingerprint );
		attempts.add( fingerprint );
		workspaceStorage.set( attemptsKey, [ ...attempts ].join( "," ) );
		let response: Response;
		try {
			response = await fetch( endpoint, {
				method: "PUT",
				signal: AbortSignal.timeout( requestTimeoutMs ),
				headers: {
					"Content-Type": "application/json",
					...( scope.kind === "account" ? { "X-Workspace-Scope": scope.scope } : {} ),
				},
				body: `{"baseRevision":${ JSON.stringify( revision ) },"review":${ raw }}`,
			} );
		} catch {
			return "offline";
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
			workspaceStorage.remove( pendingKey );
			return "pushed";
		}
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
	const raw = JSON.stringify( review );
	try {
		restoreState( raw, datasets() );
	} catch {
		return "invalid";
	}
	workspaceStorage.set( reviewStorageKey, raw );
	workspaceStorage.remove( attemptsKey );
	workspaceStorage.set( revisionKey, revision );
	workspaceStorage.remove( pendingKey );
	return replacesEdits ? "replaced" : "pulled";
}
