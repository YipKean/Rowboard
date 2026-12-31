"use client";
import { createContext, useContext, useState, useEffect } from "react";
import { useToday } from "./useToday";
import { defaultZone } from "./days";

const key                = "general-data-dashboard.time-zone.v1";
const initial            = {
	zone: defaultZone,
	device: defaultZone,
	zones: [ defaultZone, "UTC" ],
	invalid: false,
	failed: false,
};
export const ZoneContext = createContext( {
	...initial,
	today: "",
	select: ( zone: string ) => {
		void zone;
	},
} );
export function useZone() {
	return useContext( ZoneContext );
}
export function useTimeZone() {
	const [ state, setState ] = useState( initial );
	useEffect( () => {
		let active = true;
		queueMicrotask( () => {
			if ( !active ) {
				return;
			}
			let stored      = null;
			try {
				stored = localStorage.getItem( key );
			} catch {
				/* Browser storage is optional. */
			}
			let zone        = defaultZone;
			if ( stored && !/^[+-]/.test( stored ) ) {
				try {
					new Intl.DateTimeFormat( "en", { timeZone: stored } );
					zone = stored;
				} catch {
					/* Keep the default until an explicit choice. */
				}
			}
			const device    = Intl.DateTimeFormat().resolvedOptions().timeZone;
			const supported =
				( Intl as typeof Intl & { supportedValuesOf?: ( key: string ) => string[] } ).supportedValuesOf?.(
					"timeZone"
				) ?? [];
			setState( {
				zone,
				device,
				zones: [ ...new Set( [ defaultZone, device, "UTC", ...supported, zone ] ) ],
				invalid: stored !== null && stored !== zone,
				failed: false,
			} );
		} );
		return () => {
			active = false;
		};
	}, [] );
	function select( zone: string ) {
		let failed = false;
		try {
			localStorage.setItem( key, zone );
		} catch {
			failed = true;
		}
		setState( { ...state, zone, invalid: false, failed } );
	}
	const today               = useToday( state.zone );
	return { ...state, select, today };
}
