import { useCallback, useEffect, useState } from "react";
import { workspaceStorage } from "@/lib/session/scopedStorage";

const SEEN_KEY = "general-data-dashboard.demo-tour.v1";

function _seen() {
	try {
		return workspaceStorage.get( SEEN_KEY ) !== null;
	} catch {
		// Without storage it would greet the visitor on every visit.
		return true;
	}
}

/** Offers the tour once in each browser, as soon as a demo is `ready`. The menu starts it again. */
export function useDemoTour( ready: boolean ) {
	const [ running, setRunning ] = useState<"offer" | "menu" | null>( null );
	useEffect( () => {
		if ( ready && !_seen() ) {
			// eslint-disable-next-line react-hooks/set-state-in-effect
			setRunning( ( current ) => current ?? "offer" );
		}
	}, [ ready ] );
	const start                   = useCallback( () => setRunning( "menu" ), [] );
	const end                     = useCallback( () => {
		try {
			workspaceStorage.set( SEEN_KEY, "1" );
		} catch {
			// It only means another offer on the next visit.
		}
		setRunning( null );
	}, [] );
	return { running, start, end };
}
