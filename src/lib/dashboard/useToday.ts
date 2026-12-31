"use client";
import { useSyncExternalStore } from "react";
import { dayInZone } from "./days";
function subscribe( check: () => void ) {
	const timer = setInterval( check, 60000 );
	function visible() {
		if ( !document.hidden ) {
			check();
		}
	}
	document.addEventListener( "visibilitychange", visible );
	return () => {
		clearInterval( timer );
		document.removeEventListener( "visibilitychange", visible );
	};
}
export function useToday( zone: string ) {
	return useSyncExternalStore(
		subscribe,
		() => dayInZone( Date.now(), zone )!,
		() => ""
	);
}
