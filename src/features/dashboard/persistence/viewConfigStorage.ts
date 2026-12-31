import { hasOfflineViewDrafts } from "./offlineViewDrafts";
import { hasViewWorkingCopies } from "./viewWorkingCopy";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { workspaceStorage } from "@/lib/session/scopedStorage";
import { pageWorkspaceScope, scopedName, scopeIsCurrent } from "@/lib/session/workspaceScope";
import {
	parseDashboardConfig,
	serializeDashboardConfig,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import { VIEW_FORMAT, VIEW_FORMAT_HEADER } from "@/lib/dashboard/viewFormat";

// The server copy is the saved version. This browser keeps the last one it saw for offline reopening.
const cacheKey       = "general-data-dashboard.view-config.v1";
const revisionKey    = "general-data-dashboard.view-config-revision.v1";
const serverCacheKey = "general-data-dashboard.view-config-server.v1";
const endpoint       = "/api/views";
const DRAFT_CHECK_MS = 15_000;

export type ViewStore = {
	mode: "server" | "local";
	revision: string;
	cacheWarning?: boolean;
	// Saved views this device cannot open (their datasets are missing). Kept untouched on every save.
	hiddenViews: DashboardViewConfig[];
	// The saved views need a newer build than this page. Nothing here may replace them.
	unreadable?: true;
};

export type LoadedViews = {
	config: DashboardConfig | null;
	store: ViewStore;
	offline: boolean;
	// The server wants a sign-in; this browser's cached copy is shown and nothing is saved.
	signedOut: boolean;
	cacheWarning?: boolean;
};

export class ViewNetworkError extends Error {}
export class ViewConflictError extends Error {}
export class ViewSignedOutError extends Error {}
export class ViewForbiddenError extends Error {}
export class ViewUpdateRequiredError extends Error {}

class ReadRejectedError extends Error {
	constructor( readonly status: number ) {
		super( "Saved views could not be read." );
	}
}

export async function loadViewConfig( datasets: DatasetDefinition[] ): Promise<LoadedViews> {
	const before = _cacheEnvelope();
	const cache  = _readCache();
	let response: { enabled: boolean; revision?: string; config?: unknown };
	try {
		response = await _readServer();
	} catch ( error ) {
		const loaded = _loaded( cache.text, datasets, cache.mode, cache.revision, true, cache.warning );
		return error instanceof ReadRejectedError && error.status === 401
			? { ...loaded, offline: false, signedOut: true }
			: loaded;
	}
	if ( !response.enabled ) {
		return _loaded( cache.text, datasets, "local", cache.text ?? "", false, cache.warning );
	}
	const scope  = pageWorkspaceScope();
	if ( scope.kind === "unknown" || scope.kind === "signedOut" ) {
		return {
			..._loaded( cache.text, datasets, cache.mode, cache.revision, false, cache.warning ),
			signedOut: true,
		};
	}
	if ( response.config && !parseDashboardConfig( response.config ) ) {
		// The offline copy keeps the last views this build could open, at their own revision.
		const revision = cache.mode === "server" ? cache.revision : "";
		const loaded   = _loaded( cache.text, datasets, "server", revision, false );
		return { ...loaded, store: { ...loaded.store, unreadable: true } };
	}
	if ( response.config ) {
		const text         = JSON.stringify( response.config );
		const cacheWarning = !( await _writeServerCache( text, response.revision ?? "", before ) );
		return _loaded( text, datasets, "server", response.revision ?? "", false, cacheWarning );
	}
	// An absent server copy is a conflict for an existing draft or kept edit, never an invitation to restore
	// its old base. Views saved only in this browser were never there, so a kept edit does not hold them back.
	if ( hasOfflineViewDrafts() || ( cache.mode === "server" && hasViewWorkingCopies() ) ) {
		return _loaded( null, datasets, "server", response.revision ?? "", false, cache.warning );
	}
	return _seedServer( cache.text, datasets, response.revision ?? "", cache.warning );
}

export async function saveViewConfig( config: DashboardConfig, store: ViewStore ): Promise<ViewStore> {
	if ( store.unreadable ) {
		throw new ViewUpdateRequiredError();
	}
	const ids          = new Set( config.views.map( ( view ) => view.id ) );
	if ( store.hiddenViews.some( ( view ) => ids.has( view.id ) ) ) {
		throw new Error( "A view this device cannot open has the same id." );
	}
	const text         = serializeDashboardConfig( { ...config, views: [ ...config.views, ...store.hiddenViews ] } );
	if ( store.mode === "local" ) {
		const current = _readCache();
		if ( current.warning ) {
			throw new Error( "Could not read this browser’s saved views." );
		}
		if ( ( current.text ?? "" ) !== store.revision ) {
			throw new ViewConflictError();
		}
		_writeLocalCache( text );
		return { ...store, revision: text };
	}
	const scope        = pageWorkspaceScope();
	if ( scope.kind === "unknown" || scope.kind === "signedOut" || !scopeIsCurrent() ) {
		throw new ViewSignedOutError();
	}
	const before       = _cacheEnvelope();
	const response     = await fetch( endpoint, {
		method: "PUT",
		headers: {
			"Content-Type": "application/json",
			[ VIEW_FORMAT_HEADER ]: String( VIEW_FORMAT ),
			...( scope.kind === "account" ? { "X-Workspace-Scope": scope.scope } : {} ),
		},
		body: JSON.stringify( { baseRevision: store.revision, config: JSON.parse( text ) } ),
	} ).catch( () => {
		throw new ViewNetworkError();
	} );
	if ( response.status === 401 ) {
		throw new ViewSignedOutError();
	}
	if ( response.status === 403 ) {
		throw new ViewForbiddenError();
	}
	if ( response.status === 409 ) {
		const body = await response.json().catch( () => null );
		throw body?.updateRequired ? new ViewUpdateRequiredError() : new ViewConflictError();
	}
	if ( !response.ok ) {
		throw new Error( "Saved views could not be written." );
	}
	const { revision } = ( await response.json() ) as { revision: string };
	const cacheWarning = !( await _writeServerCache( text, revision, before ) );
	return { ...store, revision, cacheWarning };
}

/**
 * The store to save to once a signed-out page may have a session again. A store that never reached the
 * server starts from the empty revision, so the server refuses it as a conflict unless it has no views.
 */
export function resumeServerStore( store: ViewStore ): ViewStore {
	return store.mode === "server" ? store : { ...store, mode: "server", revision: "" };
}

/** True when the server lets this browser read the saved views now. */
export async function canReadServerViews() {
	try {
		return ( await fetch( endpoint, { cache: "no-store" } ) ).ok;
	} catch {
		return false;
	}
}

/** The last saved views this browser knows, including ones it cannot open, for replacement impact checks. */
export function readViewConfigForImpact() {
	const cache  = _readCache();
	if ( cache.warning ) {
		throw new Error( "Saved views could not be validated." );
	}
	const raw    = cache.text;
	if ( !raw ) {
		return null;
	}
	const config = parseDashboardConfig( JSON.parse( raw ) );
	if ( !config ) {
		throw new Error( "Saved views could not be validated." );
	}
	return config;
}

/** Writes this browser's copy directly. Test fixtures use it to start from known views. */
export function writeViewConfig( config: DashboardConfig ) {
	_writeLocalCache( serializeDashboardConfig( config ) );
}

/**
 * The server's views for checking a draft. Unlike opening, it never seeds an empty server from the
 * browser cache. The copy it reads becomes this account's offline copy, with its own revision.
 */
export async function readDraftBase(
	isCurrent: () => boolean
): Promise<{ revision: string; config: DashboardConfig | null; cacheWarning: boolean }> {
	const before       = _cacheEnvelope();
	const response     = await fetch( endpoint, {
		cache: "no-store",
		signal: AbortSignal.timeout( DRAFT_CHECK_MS ),
	} ).catch( () => {
		throw new ViewNetworkError();
	} );
	if ( response.status === 401 ) {
		throw new ViewSignedOutError();
	}
	if ( response.status === 403 ) {
		throw new ViewForbiddenError();
	}
	if ( !response.ok ) {
		throw new Error( "Cannot check saved views." );
	}
	const body         = await response.json();
	const config       = parseDashboardConfig( body.config );
	if ( !body.enabled || typeof body.revision !== "string" ) {
		throw new Error( "Invalid saved views." );
	}
	if ( body.config !== null && !config ) {
		throw new ViewUpdateRequiredError();
	}
	// An older background check must not replace a newer publish or a new account's copy.
	if ( !isCurrent() || !scopeIsCurrent() ) {
		throw new ViewSignedOutError();
	}
	const cacheWarning = !( await _writeServerCache(
		config ? serializeDashboardConfig( config ) : "null",
		body.revision,
		before,
		isCurrent
	) );
	if ( !isCurrent() || !scopeIsCurrent() ) {
		throw new ViewSignedOutError();
	}
	return { revision: body.revision, config, cacheWarning };
}

async function _readServer() {
	const response = await fetch( endpoint, { cache: "no-store" } );
	if ( !response.ok ) {
		throw new ReadRejectedError( response.status );
	}
	return response.json();
}

// Views saved in this browser before server storage existed, or after the server copy was removed, move to the server.
async function _seedServer(
	cached: string | null,
	datasets: DatasetDefinition[],
	revision: string,
	cacheWarning = false
) {
	const store = { mode: "server" as const, revision, hiddenViews: [] };
	const local = cached ? parseDashboardConfig( JSON.parse( cached ) ) : null;
	if ( !local ) {
		return _loaded( cached, datasets, "server", revision, false, cacheWarning );
	}
	try {
		const saved = await saveViewConfig( local, store );
		return _loaded( cached, datasets, "server", saved.revision, false, saved.cacheWarning || cacheWarning );
	} catch {
		return _loaded( cached, datasets, "server", revision, false, cacheWarning );
	}
}

function _cacheEnvelope() {
	try {
		return workspaceStorage.get( serverCacheKey );
	} catch {
		return undefined;
	}
}

// Revisions are opaque. A different envelope means another request finished
// while this one was in flight. Never replace it with a possibly older response.
async function _writeServerCache(
	text: string,
	revision: string,
	before: string | null | undefined,
	isCurrent = () => true
) {
	try {
		const commit = async () => {
			const current = _cacheEnvelope();
			if ( !isCurrent() || !scopeIsCurrent() || before === undefined || current === undefined ) {
				return false;
			}
			const next    = JSON.stringify( { config: JSON.parse( text ), revision } );
			if ( current !== before ) {
				return current === next;
			}
			workspaceStorage.set( serverCacheKey, next );
			return true;
		};
		if ( typeof navigator !== "undefined" && navigator.locks ) {
			return await navigator.locks.request( scopedName( serverCacheKey ), commit );
		}
		return await commit();
	} catch {
		return false;
	}
}

function _writeLocalCache( text: string ) {
	workspaceStorage.set( cacheKey, text );
	workspaceStorage.remove( revisionKey );
	workspaceStorage.remove( serverCacheKey );
}

type CachedViews = { mode: ViewStore["mode"]; text: string | null; revision: string; warning?: boolean };

function _readCache(): CachedViews {
	const unreadable: CachedViews = { mode: "server", text: null, revision: "", warning: true };
	try {
		const envelope = workspaceStorage.get( serverCacheKey );
		if ( envelope !== null ) {
			const saved = JSON.parse( envelope );
			if ( saved?.config === null && saved.revision === "" ) {
				return { mode: "server", text: null, revision: "" };
			}
			if ( typeof saved?.revision !== "string" ) {
				return unreadable;
			}
			const text  = JSON.stringify( saved.config ) ?? null;
			return parseDashboardConfig( saved.config )
				? { mode: "server", text, revision: saved.revision }
				: { ...unreadable, text };
		}
		const text     = workspaceStorage.get( cacheKey );
		const revision = workspaceStorage.get( revisionKey );
		if ( revision === null ) {
			return { mode: "local", text, revision: text ?? "" };
		}
		// A legacy revision without its matching body cannot authorize a later save.
		return text === null ? unreadable : { mode: "server", text, revision };
	} catch {
		return unreadable;
	}
}

function _loaded(
	text: string | null,
	datasets: DatasetDefinition[],
	mode: ViewStore["mode"],
	revision: string,
	offline: boolean,
	cacheWarning = false
): LoadedViews {
	const raw                     = text ? JSON.parse( text ) : null;
	const { config, hiddenViews } = splitByDatasets( raw, datasets );
	const unreadable              = raw !== null && !parseDashboardConfig( raw );
	return {
		config,
		store: { mode, revision, hiddenViews, ...( unreadable ? { unreadable } : {} ) },
		offline,
		signedOut: false,
		...( cacheWarning ? { cacheWarning: true } : {} ),
	};
}

/** Views whose datasets this device has; the rest stay saved but hidden. */
export function splitByDatasets( raw: unknown, datasets: DatasetDefinition[] ) {
	const all                                = parseDashboardConfig( raw );
	if ( !all ) {
		return { config: null, hiddenViews: [] };
	}
	const usable: DashboardViewConfig[]      = [];
	const hiddenViews: DashboardViewConfig[] = [];
	for ( const view of all.views ) {
		const checked = parseDashboardConfig( { ...all, activeViewId: view.id, views: [ view ] }, datasets );
		if ( checked ) {
			usable.push( checked.views[ 0 ] );
		} else {
			hiddenViews.push( view );
		}
	}
	if ( !usable.length ) {
		return { config: null, hiddenViews };
	}
	const activeViewId                       = usable.some( ( view ) => view.id === all.activeViewId )
		? all.activeViewId
		: usable[ 0 ].id;
	return { config: { ...all, activeViewId, views: usable }, hiddenViews };
}
