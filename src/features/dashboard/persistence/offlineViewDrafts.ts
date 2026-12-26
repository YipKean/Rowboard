import { workspaceStorage } from "@/lib/session/scopedStorage";
import { newUuid } from "@/lib/newId";
import {
	isCacheScope,
	isSigningOut,
	pageWorkspaceScope,
	scopeIsCurrent,
	withAccountEditLock,
} from "@/lib/session/workspaceScope";
import type { SessionState } from "@/lib/session/session";
import {
	DASHBOARD_CONFIG_VERSION,
	parseDashboardConfig,
	serializeDashboardConfig,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";

// `base` is the saved view the edit started from. Publishing requires the server to still hold it.
export type OfflineViewDraft = {
	id: string;
	revision: string;
	view: DashboardViewConfig;
	base: DashboardViewConfig | null;
	savedAt: string;
};

const DRAFT_KEY_PREFIX       = "general-data-dashboard.offline-view-draft.v1.";
const PERMISSION_KEY         = "general-data-dashboard.offline-view-draft-permission.v1";
const MAX_REVISION_LENGTH    = 1_024;
const DRAFT_ID_PATTERN       = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failedPermissionWrites = new Set<string>();

function currentAccountScope() {
	const scope = pageWorkspaceScope();
	return scope.kind === "account" && scopeIsCurrent() ? scope.scope : null;
}

function draftKey( id: string ) {
	return DRAFT_KEY_PREFIX + id;
}

function isDraftId( value: unknown ): value is string {
	return typeof value === "string" && DRAFT_ID_PATTERN.test( value );
}

function idsForAccount( scope: string ) {
	const ids    = new Set<string>();
	const suffix = "@" + scope;
	for ( let index = 0; index < localStorage.length; index += 1 ) {
		const key = localStorage.key( index );
		if ( key?.startsWith( DRAFT_KEY_PREFIX ) && key.endsWith( suffix ) ) {
			const id = key.slice( DRAFT_KEY_PREFIX.length, -suffix.length );
			if ( isDraftId( id ) ) {
				ids.add( id );
			}
		}
	}
	return [ ...ids ];
}

function validatedView( raw: unknown ): DashboardViewConfig | null {
	if ( !raw || typeof raw !== "object" || Array.isArray( raw ) ) {
		return null;
	}
	const id = ( raw as { id?: unknown } ).id;
	if ( typeof id !== "string" ) {
		return null;
	}
	try {
		const config     = parseDashboardConfig( {
			version: DASHBOARD_CONFIG_VERSION,
			activeViewId: id,
			views: [ raw ],
		} );
		if ( !config ) {
			return null;
		}
		const normalized = JSON.parse( serializeDashboardConfig( config ) ) as DashboardConfig;
		return normalized.views[ 0 ] ?? null;
	} catch {
		return null;
	}
}

function validatedDraft( id: string, raw: unknown ): OfflineViewDraft | null {
	if ( !raw || typeof raw !== "object" || Array.isArray( raw ) ) {
		return null;
	}
	const value = raw as Record<string, unknown>;
	if (
		value.id !== id ||
		typeof value.revision !== "string" ||
		value.revision.length > MAX_REVISION_LENGTH ||
		typeof value.savedAt !== "string"
	) {
		return null;
	}
	const view  = validatedView( value.view );
	const base  = validatedView( value.base );
	// Earlier drafts had no saved base. Preserve them for review only.
	if ( !view || ( value.base !== undefined && ( !base || base.id !== view.id ) ) ) {
		return null;
	}
	try {
		if ( new Date( value.savedAt ).toISOString() !== value.savedAt ) {
			return null;
		}
	} catch {
		return null;
	}
	return { id, revision: value.revision, view, base, savedAt: value.savedAt };
}

function newDraftId() {
	for ( let attempt = 0; attempt < 3; attempt += 1 ) {
		const id = newUuid();
		if ( isDraftId( id ) && workspaceStorage.get( draftKey( id ) ) === null ) {
			return id;
		}
	}
	throw new Error( "A unique offline view draft could not be created." );
}

/**
 * Stores one draft of a saved view. It waits for a sign-out in progress, and fails once that sign-out
 * has moved the browser away from this account.
 */
export function saveOfflineViewDraft(
	view: DashboardViewConfig,
	base: DashboardViewConfig,
	revision: string
): Promise<OfflineViewDraft> {
	const scope = currentAccountScope();
	return withAccountEditLock( scope, async () => {
		if ( scope && ( await isSigningOut( scope ) ) ) {
			throw new Error( "This account is signing out of this browser." );
		}
		return _storeDraft( view, base, revision );
	} );
}

/** True for a stored draft key that is not one of `ids`. */
export function isOtherDraftKey( key: string, ids: string[] ) {
	if ( !key.startsWith( DRAFT_KEY_PREFIX ) ) {
		return false;
	}
	const id = key.slice( DRAFT_KEY_PREFIX.length ).split( "@" )[ 0 ];
	return !ids.includes( id );
}

function _storeDraft( view: DashboardViewConfig, base: DashboardViewConfig, revision: string ) {
	if ( currentAccountScope() === null ) {
		throw new Error( "Offline view drafts require the current account workspace." );
	}
	if ( !canDraftOffline() ) {
		throw new Error( "Offline view drafts require a confirmed editor or owner permission." );
	}
	if ( typeof revision !== "string" || revision.length > MAX_REVISION_LENGTH ) {
		throw new Error( "The saved view revision is invalid." );
	}
	const cleanView               = validatedView( view );
	const cleanBase               = validatedView( base );
	if ( !cleanView || !cleanBase || cleanBase.id !== cleanView.id ) {
		throw new Error( "The saved view configuration is invalid." );
	}
	const draft: OfflineViewDraft = {
		id: newDraftId(),
		revision,
		view: cleanView,
		base: cleanBase,
		savedAt: new Date().toISOString(),
	};
	workspaceStorage.set( draftKey( draft.id ), JSON.stringify( draft ) );
	return draft;
}

export function readOfflineViewDrafts(): OfflineViewDraft[] {
	const scope  = currentAccountScope();
	if ( scope === null ) {
		throw new Error( "Offline view drafts are unavailable outside the current account workspace." );
	}
	const drafts = idsForAccount( scope ).flatMap( ( id ) => {
		const value = workspaceStorage.get( draftKey( id ) );
		if ( value === null ) {
			return [];
		}
		try {
			const draft = validatedDraft( id, JSON.parse( value ) );
			return draft ? [ draft ] : [];
		} catch {
			return [];
		}
	} );
	if ( !scopeIsCurrent() ) {
		throw new Error( "This page's account changed while offline view drafts were being read." );
	}
	return drafts.sort(
		( left, right ) => right.savedAt.localeCompare( left.savedAt ) || right.id.localeCompare( left.id )
	);
}

export function removeOfflineViewDraft( id: string ): void {
	if ( !isDraftId( id ) ) {
		throw new Error( "The offline view draft id is invalid." );
	}
	if ( currentAccountScope() === null ) {
		throw new Error( "Offline view drafts require the current account workspace." );
	}
	workspaceStorage.remove( draftKey( id ) );
}

/**
 * The drafts sign-out would discard, one id per saved draft, so a draft saved later is a new entry.
 * `unreadable` stands for drafts that cannot be listed, so they are never discarded unannounced.
 */
export function offlineViewDraftIds(): string[] {
	const scope = pageWorkspaceScope();
	if ( scope.kind !== "account" ) {
		return [];
	}
	try {
		return scopeIsCurrent() ? idsForAccount( scope.scope ) : [ "unreadable" ];
	} catch {
		return [ "unreadable" ];
	}
}

export function hasOfflineViewDrafts(): boolean {
	return offlineViewDraftIds().length > 0;
}

/** True when `view` is, by keys and values, the saved view this draft was edited from. */
export function isDraftBase( draft: OfflineViewDraft, view: DashboardViewConfig | undefined ): boolean {
	const clean = view ? validatedView( view ) : null;
	return !!clean && _sameValue( clean, draft.base );
}

function _sameValue( left: unknown, right: unknown ): boolean {
	if ( left === right ) {
		return true;
	}
	if ( !left || !right || typeof left !== "object" || typeof right !== "object" ) {
		return false;
	}
	if ( Array.isArray( left ) !== Array.isArray( right ) ) {
		return false;
	}
	const leftKeys  = Object.keys( left );
	const rightKeys = Object.keys( right );
	return (
		leftKeys.length === rightKeys.length &&
		leftKeys.every(
			( key ) =>
				Object.hasOwn( right, key ) &&
				_sameValue( ( left as Record<string, unknown> )[ key ], ( right as Record<string, unknown> )[ key ] )
		)
	);
}

export function rememberViewPermission( session: SessionState ): void {
	const scope = pageWorkspaceScope();
	if (
		session.status !== "signedIn" ||
		!isCacheScope( session.scope ) ||
		scope.kind !== "account" ||
		scope.scope !== session.scope ||
		!scopeIsCurrent()
	) {
		return;
	}
	try {
		const value = JSON.stringify( { scope: session.scope, role: session.role } );
		if ( workspaceStorage.get( PERMISSION_KEY ) !== value ) {
			workspaceStorage.remove( PERMISSION_KEY );
			workspaceStorage.set( PERMISSION_KEY, value );
		}
		failedPermissionWrites.delete( session.scope );
	} catch {
		failedPermissionWrites.add( session.scope );
	}
}

export function canDraftOffline(): boolean {
	const scope = currentAccountScope();
	if ( scope === null || failedPermissionWrites.has( scope ) ) {
		return false;
	}
	try {
		const value      = workspaceStorage.get( PERMISSION_KEY );
		if ( value === null ) {
			return false;
		}
		const permission = JSON.parse( value ) as { scope?: unknown; role?: unknown };
		return (
			permission?.scope === scope &&
			( permission.role === "owner" || permission.role === "editor" ) &&
			scopeIsCurrent()
		);
	} catch {
		return false;
	}
}
