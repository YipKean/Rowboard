"use client";

import { useEffect } from "react";

export default function ServiceWorkerRegistration() {
	useEffect( () => {
		if ( process.env.NODE_ENV !== "production" || !( "serviceWorker" in navigator ) ) {
			return;
		}

		void navigator.serviceWorker.register( "/service-worker.js" ).catch( ( error ) => {
			console.warn( "Could not register the dashboard for offline use.", error );
		} );
	}, [] );

	return null;
}
