"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSession, type SessionState } from "@/lib/session/session";

/**
 * Who is signed in, read when the page opens, when it is shown again or back online, and whenever
 * `refresh` is called (after the server refused a request). Only the newest read is kept.
 */
export function useSession(): [SessionState, () => void] {
	const [ session, setSession ] = useState<SessionState>( { status: "loading" } );
	const latestRef               = useRef( 0 );
	const refresh                 = useCallback( () => {
		const read = ++latestRef.current;
		void fetchSession().then( ( next ) => _keepNewest( read, latestRef.current, next, setSession ) );
	}, [] );
	useEffect( () => {
		function refreshWhenShown() {
			if ( document.visibilityState === "visible" ) {
				refresh();
			}
		}
		refresh();
		document.addEventListener( "visibilitychange", refreshWhenShown );
		window.addEventListener( "online", refreshWhenShown );
		return () => {
			// A read still out when the page goes away must not set state.
			latestRef.current++;
			document.removeEventListener( "visibilitychange", refreshWhenShown );
			window.removeEventListener( "online", refreshWhenShown );
		};
	}, [ refresh ] );
	return [ session, refresh ];
}

function _keepNewest(
	read: number,
	latest: number,
	next: SessionState,
	setSession: ( state: SessionState ) => void
) {
	if ( read === latest ) {
		setSession( next );
	}
}
