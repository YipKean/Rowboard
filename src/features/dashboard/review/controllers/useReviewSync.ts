"use client";
import { scopedName } from "@/lib/session/workspaceScope";
import {
	useCallback,
	useEffect,
	useState,
	useRef,
	type Dispatch,
	type SetStateAction,
	type RefObject,
} from "react";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import {
	hasPendingReview,
	pushReview,
	reviewStorageKey,
	syncReview,
	type ReviewSync,
} from "../persistence/reviewStorage";

export type ReviewMessage =
	| "readFailed"
	| "storageSynced"
	| "syncFailed"
	| "stale"
	| "writeFailed"
	| "remoteSynced"
	| "syncReplaced"
	| "syncOffline"
	| "syncSignedOut"
	| "syncForbidden"
	| "invalidRemote"
	| "uploadFailed";

function _blockedMessage( outcome: ReviewSync ): ReviewMessage | null {
	if ( outcome === "signedOut" ) {
		return "syncSignedOut";
	}
	return outcome === "forbidden" ? "syncForbidden" : null;
}

type SyncIntent = "push" | "refresh";
type Props      = {
	restoreReady: boolean;
	adoptStored: ( message: ReviewMessage | null ) => void;
	datasetsRef: RefObject<DatasetDefinition[]>;
	canPersistRef: RefObject<boolean>;
	setError: Dispatch<SetStateAction<ReviewMessage | null>>;
};
export function useReviewSync( { restoreReady, adoptStored, datasetsRef, canPersistRef, setError }: Props ) {
	const [ ready, setReady ]     = useState( false );
	const [ storage, setStorage ] = useState<"server" | "local">( "local" );
	const [ refused, setRefused ] = useState( false );
	const serverOffRef            = useRef( false );
	// Set while the server refuses this session. Edits stay pending and stop being pushed; an explicit
	// refresh (back on the tab, back online) asks again, which picks up a sign-in made in another tab.
	const blockedRef              = useRef<ReviewMessage | null>( null );
	const syncingRef              = useRef( false );

	const pending   = useRef<SyncIntent | null>( null );
	const applySync = useCallback(
		( outcome: ReviewSync, initial: boolean ) => {
			serverOffRef.current = outcome === "off";
			blockedRef.current   = _blockedMessage( outcome );
			setRefused( blockedRef.current !== null );
			if ( outcome === "off" ) {
				setStorage( "local" );
				return;
			}
			if ( blockedRef.current ) {
				setStorage( "local" );
				if ( canPersistRef.current && hasPendingReview() ) {
					setError( blockedRef.current );
				}
				return;
			}
			if ( outcome === "replaced" ) {
				adoptStored( "syncReplaced" );
			} else if ( outcome === "pulled" ) {
				adoptStored( initial ? null : "remoteSynced" );
			}
			if ( outcome === "invalid" ) {
				setError( "invalidRemote" );
				return;
			}
			if ( outcome === "offline" || outcome === "failed" ) {
				if ( canPersistRef.current && hasPendingReview() ) {
					setError( outcome === "offline" ? "syncOffline" : "uploadFailed" );
				}
				return;
			}
			setStorage( "server" );
			setError( ( current ) =>
				current === "syncOffline" ||
				current === "uploadFailed" ||
				current === "invalidRemote" ||
				current === "syncSignedOut" ||
				current === "syncForbidden"
					? null
					: current
			);
		},
		[ adoptStored, canPersistRef, setError ]
	);

	const runSync = useCallback(
		( intent: SyncIntent, initial = false ) => {
			if ( serverOffRef.current || ( blockedRef.current && intent === "push" ) ) {
				return;
			}
			if ( syncingRef.current ) {
				// An explicit refresh must survive a refused push so another tab's sign-in is noticed.
				if ( pending.current !== "refresh" ) {
					pending.current = intent;
				}
				return;
			}
			syncingRef.current = true;
			void ( async () => {
				try {
					let task = intent === "refresh" ? syncReview : pushReview;
					do {
						pending.current = null;
						const outcome   = await task( () => datasetsRef.current ).catch( () => "failed" as const );
						applySync( outcome, initial );
						initial         = false;
						// A follow-up reconciles server changes before sending any remaining edits.
						task            = syncReview;
					} while (
						pending.current &&
						!serverOffRef.current &&
						( pending.current === "refresh" || !blockedRef.current )
					);
				} catch ( error ) {
					console.warn( "Review sync could not update browser storage.", error );
					setError( "syncFailed" );
				} finally {
					syncingRef.current = false;
				}
			} )();
		},
		[ applySync, datasetsRef, setError ]
	);
	useEffect( () => {
		if ( !restoreReady ) {
			return;
		}
		let active = true;
		queueMicrotask( () => {
			if ( active ) {
				adoptStored( null );
				setReady( true );
				runSync( "refresh", true );
			}
		} );
		return () => {
			active = false;
		};
	}, [ restoreReady, adoptStored, runSync ] );

	useEffect( () => {
		if ( !restoreReady ) {
			return;
		}
		const onStorage = ( event: StorageEvent ) => {
			if ( event.key === scopedName( reviewStorageKey ) || event.key === null ) {
				adoptStored( "storageSynced" );
			}
		};
		window.addEventListener( "storage", onStorage );
		return () => window.removeEventListener( "storage", onStorage );
	}, [ restoreReady, adoptStored ] );

	// Picks up other devices' edits when this one returns to the dashboard or comes back online.
	useEffect( () => {
		if ( !ready ) {
			return;
		}
		const refresh = () => {
			if ( document.visibilityState === "visible" ) {
				runSync( "refresh" );
			}
		};
		window.addEventListener( "online", refresh );
		document.addEventListener( "visibilitychange", refresh );
		return () => {
			window.removeEventListener( "online", refresh );
			document.removeEventListener( "visibilitychange", refresh );
		};
	}, [ ready, runSync ] );

	return { ready, storage, refused, blockedRef, runSync };
}
