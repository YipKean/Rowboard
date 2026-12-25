"use client";

import { useEffect } from "react";
import type { SessionState } from "@/lib/session/session";
import {
	isScopeEvent,
	isLeavingEvent,
	leavingAccount,
	withAccountEditLock,
	pageWorkspaceScope,
	scopeForSession,
	scopeIsCurrent,
	storeScope,
} from "@/lib/session/workspaceScope";

function _reloadIfMoved() {
	if ( !scopeIsCurrent() ) {
		window.location.reload();
	}
}

/**
 * Keeps this page on the account the server names. A sign-in as another account, or a sign-out or
 * sign-in in another tab, reloads the page so it reads only that account's copy.
 */
export function useWorkspaceScope( session: SessionState ) {
	useEffect( () => {
		if ( !scopeIsCurrent() ) {
			window.location.reload();
			return;
		}
		const next = scopeForSession( session, pageWorkspaceScope() );
		if ( next && storeScope( next ) ) {
			window.location.reload();
		}
	}, [ session ] );

	useEffect( () => {
		function onStorage( event: StorageEvent ) {
			const scope = pageWorkspaceScope();
			if ( isLeavingEvent( event ) && event.newValue && scope.kind === "account" ) {
				// A refused logout leaves this tab mounted. A lost response or a failed
				// marker transition must also hide tabs that never saw a scope change.
				void withAccountEditLock( scope.scope, () => {
					if ( leavingAccount()?.scope === scope.scope ) {
						window.location.reload();
					}
				} ).catch( () => window.location.reload() );
			}
			if ( isScopeEvent( event ) ) {
				_reloadIfMoved();
			}
		}
		function onShown() {
			if ( document.visibilityState === "visible" ) {
				_reloadIfMoved();
			}
		}
		window.addEventListener( "storage", onStorage );
		window.addEventListener( "pageshow", _reloadIfMoved );
		document.addEventListener( "visibilitychange", onShown );
		return () => {
			window.removeEventListener( "storage", onStorage );
			window.removeEventListener( "pageshow", _reloadIfMoved );
			document.removeEventListener( "visibilitychange", onShown );
		};
	}, [] );
}
