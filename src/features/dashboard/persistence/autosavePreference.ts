// Whether edited views save by themselves. Kept in the browser and shared by every account on it, like the
// hours saved live records are kept. Absent means on.

const AUTOSAVE_KEY = "general-data-dashboard.view-autosave.v1";

const listeners             = new Set<() => void>();
// Private browsing can refuse storage; the choice then lasts for this page only.
let refused: boolean | null = null;

export function savedAutosave() {
	if ( refused !== null ) {
		return refused;
	}
	try {
		return window.localStorage.getItem( AUTOSAVE_KEY ) !== "off";
	} catch {
		return true;
	}
}

export function storeAutosave( on: boolean ) {
	try {
		window.localStorage.setItem( AUTOSAVE_KEY, on ? "on" : "off" );
		refused = null;
	} catch {
		refused = on;
	}
	listeners.forEach( ( listener ) => listener() );
}

/** Also hears the choice another tab makes. */
export function watchAutosave( listener: () => void ) {
	listeners.add( listener );
	window.addEventListener( "storage", listener );
	return () => {
		listeners.delete( listener );
		window.removeEventListener( "storage", listener );
	};
}
