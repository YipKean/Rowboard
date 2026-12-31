import { useLayoutEffect } from "react";

/**
 * Has the browser ask before a reload, a closed tab or another page, only while something would be lost.
 * A layout effect: its cleanup has run by the time a confirmed sign-out reloads the page.
 */
export function useLeaveWarning( unsaved: boolean ) {
	useLayoutEffect( () => {
		if ( !unsaved ) {
			return;
		}
		function ask( event: BeforeUnloadEvent ) {
			event.preventDefault();
			// Older Chrome and Edge ask only when this is set.
			event.returnValue = true;
		}
		window.addEventListener( "beforeunload", ask );
		return () => window.removeEventListener( "beforeunload", ask );
	}, [ unsaved ] );
}
