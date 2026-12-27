import { useEffect, useState } from "react";
import { APP_VERSION, isNewerVersion } from "@/lib/version/version";

const CHECK_EVERY_MS   = 60 * 60 * 1000;
const DISMISSED_PREFIX = "rowboard.dismissed-release.";
const dismissedHere    = new Set<string>();

function wasDismissed( version: string ) {
	if ( dismissedHere.has( version ) ) {
		return true;
	}
	try {
		return localStorage.getItem( DISMISSED_PREFIX + version ) === "1";
	} catch {
		return false;
	}
}

async function readNewRelease( signal: AbortSignal ) {
	try {
		const response         = await fetch( "/api/latest-release", { cache: "no-store", signal } );
		if ( !response.ok ) {
			return null;
		}
		const payload          = await response.json();
		const version: unknown = payload?.version;
		return isNewerVersion( version, APP_VERSION ) ? version : null;
	} catch {
		return null;
	}
}

export function useNewRelease() {
	const [ version, setVersion ] = useState<string | null>( null );

	useEffect( () => {
		let dueAt = 0;
		let pending: AbortController | undefined;

		async function check() {
			if (
				pending ||
				document.visibilityState !== "visible" ||
				!navigator.onLine ||
				Date.now() < dueAt
			) {
				return;
			}
			dueAt         = Date.now() + CHECK_EVERY_MS;
			const request = new AbortController();
			pending       = request;
			const found   = await readNewRelease( request.signal );
			if ( !request.signal.aborted ) {
				setVersion( found && !wasDismissed( found ) ? found : null );
			}
			pending       = undefined;
		}

		let timer: number | undefined;
		function schedule() {
			window.clearTimeout( timer );
			if ( document.visibilityState === "visible" && navigator.onLine ) {
				void check();
				timer = window.setTimeout( schedule, Math.max( 0, dueAt - Date.now() ) || CHECK_EVERY_MS );
			}
		}

		schedule();
		document.addEventListener( "visibilitychange", schedule );
		window.addEventListener( "online", schedule );
		window.addEventListener( "offline", schedule );
		return () => {
			window.clearTimeout( timer );
			pending?.abort();
			document.removeEventListener( "visibilitychange", schedule );
			window.removeEventListener( "online", schedule );
			window.removeEventListener( "offline", schedule );
		};
	}, [] );

	function dismiss() {
		if ( version ) {
			try {
				localStorage.setItem( DISMISSED_PREFIX + version, "1" );
			} catch {
				dismissedHere.add( version );
			}
		}
		setVersion( null );
	}

	return { version, dismiss };
}
