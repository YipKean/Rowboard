"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchSession, resumeSignOut, SignOutUnconfirmed } from "@/lib/session/session";
import { hasStoredScope, scopeForSession, storeScope, storedScope } from "@/lib/session/workspaceScope";
import { finishPendingCleanups } from "./accountWorkspace";

/**
 * Workspace hooks stay unmounted until the browser has a confirmed scope and any cleanup for that
 * account is complete. Unknown legacy caches stay quarantined if the session endpoint is offline.
 */
export function useWorkspaceScopeReady() {
	const [ ready, setReady ]             = useState( false );
	const [ failed, setFailed ]           = useState( false );
	const [ unconfirmed, setUnconfirmed ] = useState( false );
	const [ attempt, setAttempt ]         = useState( 0 );
	const retry                           = useCallback( () => setAttempt( ( value ) => value + 1 ), [] );
	useEffect( () => {
		let active = true;
		async function open() {
			try {
				await resumeSignOut( attempt > 0 );
				if ( !hasStoredScope() ) {
					const session = await fetchSession();
					// Another tab may have selected a scope while this request was in flight.
					if ( !hasStoredScope() ) {
						const next = scopeForSession( session, storedScope() );
						if ( next && !storeScope( next ) ) {
							throw new Error( "The workspace scope could not be recorded." );
						}
					}
				}
				const current = storedScope();
				await finishPendingCleanups( current.kind === "account" ? current.scope : null );
				if ( active ) {
					setFailed( false );
					setReady( true );
				}
			} catch ( error ) {
				if ( active ) {
					setUnconfirmed( error instanceof SignOutUnconfirmed );
					setFailed( true );
					setReady( false );
				}
			}
		}
		void open();
		return () => {
			active = false;
		};
	}, [ attempt ] );
	return { ready, failed, retry, unconfirmed };
}
