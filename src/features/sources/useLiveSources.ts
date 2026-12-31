"use client";

import { useEffect, useState } from "react";
import { loadLiveSources, type LiveCatalogue } from "./liveSourceStorage";

/**
 * The live sources beside the first one, or null until they are known. Connections start from this list
 * once, so it stays the same until the page reloads. Pass `ready` once the workspace scope is confirmed.
 */
export function useLiveSources( ready: boolean ) {
	const [ sources, setSources ] = useState<LiveCatalogue | null>( null );
	useEffect( () => {
		if ( !ready ) {
			return;
		}
		let active = true;
		void loadLiveSources().then( ( loaded ) => {
			if ( active ) {
				setSources( ( current ) => current ?? loaded );
			}
		} );
		return () => {
			active = false;
		};
	}, [ ready ] );
	return sources;
}
