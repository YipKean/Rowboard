import type { SessionState } from "./session";

/**
 * Whose workspace data this browser's caches hold. `unknown` quarantines caches without confirmed
 * ownership. `device` uses unscoped names only after local mode is confirmed. `account` isolates one
 * account's copy; `signedOut` isolates a server-enabled browser with no account.
 */
export type WorkspaceScope =
	{ kind: "unknown" } | { kind: "device" } | { kind: "account"; scope: string } | { kind: "signedOut" };

const MARKER_KEY              = "general-data-dashboard.workspace-scope.v1";
const CLEANUP_KEY             = "general-data-dashboard.workspace-cleanup.v1";
const LEAVING_KEY             = "general-data-dashboard.workspace-leaving.v1";
const SIGNED_OUT              = "signed-out";
const DEVICE_MARKER           = "device";
const UNKNOWN: WorkspaceScope = { kind: "unknown" };
const ACCOUNT_PREFIX          = "account:";
const SCOPE_PATTERN           = /^[0-9a-f]{16}$/;
const DEVICE: WorkspaceScope  = { kind: "device" };

/** Names the account a page belongs to, so the server can refuse it once the cookie is another account's. */
export const WORKSPACE_SCOPE_HEADER = "X-Workspace-Scope";

export class WorkspaceScopeChangedError extends Error {
	constructor() {
		super( "This page's account changed; its workspace data is no longer written." );
	}
}

export function isCacheScope( value: unknown ): value is string {
	return typeof value === "string" && SCOPE_PATTERN.test( value );
}

function _parse( value: string | null ): WorkspaceScope {
	if ( value === DEVICE_MARKER ) {
		return DEVICE;
	}
	if ( value === SIGNED_OUT ) {
		return { kind: "signedOut" };
	}
	const scope = value?.startsWith( ACCOUNT_PREFIX ) ? value.slice( ACCOUNT_PREFIX.length ) : null;
	return isCacheScope( scope ) ? { kind: "account", scope } : UNKNOWN;
}

function _serialize( scope: WorkspaceScope ) {
	if ( scope.kind === "device" ) {
		return DEVICE_MARKER;
	}
	if ( scope.kind === "unknown" ) {
		return null;
	}
	return scope.kind === "signedOut" ? SIGNED_OUT : `${ ACCOUNT_PREFIX }${ scope.scope }`;
}

export function sameScope( left: WorkspaceScope, right: WorkspaceScope ) {
	return _serialize( left ) === _serialize( right );
}

/** The scope this browser holds now. Another tab can change it at any time. */
export function storedScope(): WorkspaceScope {
	try {
		return _parse( localStorage.getItem( MARKER_KEY ) );
	} catch {
		return UNKNOWN;
	}
}

export function hasStoredScope() {
	return storedScope().kind !== "unknown";
}

/** True when `event` (a `storage` event) may have changed the stored scope. */
export function isScopeEvent( event: StorageEvent ) {
	return event.key === MARKER_KEY || event.key === null;
}

/** Records `scope` and reports whether it reads back, so a refused write never leads to a reload loop. */
export function storeScope( scope: WorkspaceScope ) {
	try {
		const value = _serialize( scope );
		if ( value === null ) {
			localStorage.removeItem( MARKER_KEY );
		} else {
			localStorage.setItem( MARKER_KEY, value );
		}
		return sameScope( storedScope(), scope );
	} catch {
		return false;
	}
}

let pageScope: WorkspaceScope | null = null;

/** The scope this page reads and writes for its whole life, fixed at its first storage use. */
export function pageWorkspaceScope(): WorkspaceScope {
	pageScope ??= storedScope();
	return pageScope;
}

/** True while no other tab has moved this browser to another scope. */
export function scopeIsCurrent() {
	return sameScope( pageWorkspaceScope(), storedScope() );
}

/** The header that names this page's account; empty without one. */
export function scopeHeader(): Record<string, string> {
	const scope = pageWorkspaceScope();
	return scope.kind === "account" ? { [ WORKSPACE_SCOPE_HEADER ]: scope.scope } : {};
}

export function assertScopeCurrent() {
	if ( !scopeIsCurrent() ) {
		throw new WorkspaceScopeChangedError();
	}
}

/** The storage name for `base` in this page's scope. Device data keeps its unscoped name. */
export function scopedName( base: string ) {
	const scope  = pageWorkspaceScope();
	if ( scope.kind === "device" ) {
		return base;
	}
	if ( scope.kind === "unknown" ) {
		return `${ base }@unknown`;
	}
	const suffix = scope.kind === "account" ? scope.scope : SIGNED_OUT;
	return `${ base }@${ suffix }`;
}

export function accountScopedName( base: string, scope: string ) {
	return `${ base }@${ scope }`;
}

/**
 * The scope a session asks for, or null to keep `current`. Expiry or lost connectivity preserves an
 * established account scope. An unknown scope remains quarantined until the server confirms a mode.
 */
export function scopeForSession( session: SessionState, current: WorkspaceScope ): WorkspaceScope | null {
	let wanted: WorkspaceScope | null = null;
	if ( session.status === "signedIn" ) {
		wanted = { kind: "account", scope: session.scope };
	} else if ( session.status === "off" ) {
		wanted = DEVICE;
	} else if ( session.status === "signedOut" && ( current.kind === "device" || current.kind === "unknown" ) ) {
		wanted = { kind: "signedOut" };
	}
	return wanted && !sameScope( wanted, current ) ? wanted : null;
}

/** Called after sign-in; navigation proceeds only when the new scope was recorded successfully. */
export function rememberAccountScope( scope: string ) {
	if ( !isCacheScope( scope ) ) {
		return;
	}
	return storeScope( { kind: "account", scope } );
}

export function isLeavingEvent( event: StorageEvent ) {
	return event.key === LEAVING_KEY;
}

// One browser session, one outstanding explicit logout. No cleanup may start
// from this record alone: the server may still reject the request.
export function leavingAccount(): { scope: string; approved: string[] } | null {
	const raw   = localStorage.getItem( LEAVING_KEY );
	if ( raw === null ) {
		return null;
	}
	const value = JSON.parse( raw );
	if (
		!isCacheScope( value?.scope ) ||
		!Array.isArray( value.approved ) ||
		!value.approved.every( ( item: unknown ) => typeof item === "string" )
	) {
		throw new Error( "Invalid pending sign-out." );
	}
	return value;
}

export function prepareSignOut( scope: string, approved: string[] ) {
	if ( leavingAccount() || !sameScope( storedScope(), { kind: "account", scope } ) ) {
		throw new Error( "Account changed or sign-out is in progress." );
	}
	const record = JSON.stringify( { scope, approved } );
	localStorage.setItem( LEAVING_KEY, record );
	if ( localStorage.getItem( LEAVING_KEY ) !== record ) {
		throw new Error( "Could not record sign-out." );
	}
}

export function forgetSignOut( scope: string ) {
	if ( leavingAccount()?.scope === scope ) {
		localStorage.removeItem( LEAVING_KEY );
	}
}

/** Account scopes whose cleanup was started and has not finished. */
export function pendingCleanups(): string[] {
	try {
		const value = JSON.parse( localStorage.getItem( CLEANUP_KEY ) ?? "[]" );
		if ( !Array.isArray( value ) ) {
			throw new Error( "The workspace cleanup list is invalid." );
		}
		return value.filter( isCacheScope );
	} catch {
		throw new Error( "The workspace cleanup list could not be read." );
	}
}

function _writeCleanups( scopes: string[] ) {
	if ( scopes.length ) {
		localStorage.setItem( CLEANUP_KEY, JSON.stringify( scopes ) );
	} else {
		localStorage.removeItem( CLEANUP_KEY );
	}
}

/**
 * Moves this browser to the signed-out scope and records that `scope` must be cleared. From here on,
 * writes from pages still in `scope` are refused, and other tabs see the change and reload.
 */
export function beginCleanup( scope: string, approved: string[] = [] ) {
	// A restarted cleanup must use the same consent, even in a different tab. The list
	// contains edit identifiers only. Older cleanup markers grant no draft deletions.
	const key     = `${ CLEANUP_KEY }.${ scope }`;
	if ( approved.length ) {
		localStorage.setItem( key, JSON.stringify( approved ) );
	} else {
		localStorage.removeItem( key );
	}
	_writeCleanups( [ ...new Set( [ ...pendingCleanups(), scope ] ) ] );
	const current = storedScope();
	if ( current.kind === "account" && current.scope !== scope ) {
		return;
	}
	if ( !storeScope( { kind: "signedOut" } ) ) {
		throw new Error( "This browser's account scope could not be changed." );
	}
}

export function approvedCleanupEdits( scope: string ): string[] {
	const saved = JSON.parse( localStorage.getItem( `${ CLEANUP_KEY }.${ scope }` ) ?? "[]" );
	return Array.isArray( saved ) ? saved.filter( ( item ) => typeof item === "string" ) : [];
}

export function finishCleanup( scope: string ) {
	localStorage.removeItem( `${ CLEANUP_KEY }.${ scope }` );
	_writeCleanups( pendingCleanups().filter( ( item ) => item !== scope ) );
}

const EDIT_LOCK       = "general-data-dashboard.account-edits.";
const SIGNED_OUT_LOCK = "general-data-dashboard.account-signed-out.";

function _locks() {
	return typeof navigator === "undefined" ? undefined : navigator.locks;
}

/**
 * Runs `run` while no other page of this browser saves a draft for `scope` or signs it out. Without
 * Web Locks (an insecure origin), it runs at once.
 */
export function withAccountEditLock<T>( scope: string | null, run: () => Promise<T> | T ): Promise<T> {
	const locks = _locks();
	if ( !scope || !locks ) {
		return Promise.resolve().then( run );
	}
	return locks.request( EDIT_LOCK + scope, async () => run() ) as Promise<T>;
}

/**
 * Marks `scope` as signed out for every page of this browser until this page unloads. Another tab sees
 * a storage write only some time later, while the lock manager answers every tab in order, so a draft
 * saved after the edit lock passes on checks this instead of the stored scope.
 */
export function holdSignedOut( scope: string ): Promise<void> {
	const locks = _locks();
	if ( !locks ) {
		return Promise.resolve();
	}
	return new Promise( ( granted, reject ) => {
		void locks
			.request( SIGNED_OUT_LOCK + scope, () => {
				granted();
				return new Promise<never>( () => undefined );
			} )
			.catch( reject );
	} );
}

/** True while a page of this browser is signing `scope` out. Call it inside the edit lock. */
export async function isSigningOut( scope: string ) {
	if ( leavingAccount()?.scope === scope ) {
		return true;
	}
	const locks         = _locks();
	if ( !locks ) {
		return false;
	}
	const { held = [] } = await locks.query();
	return held.some( ( lock ) => lock.name === SIGNED_OUT_LOCK + scope );
}
