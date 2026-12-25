"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { REMEMBERED_TOKEN, type SourceConnections } from "@/lib/datasets/contracts";
import { forgetSourceToken, listRememberedSources, rememberSourceToken } from "./rememberedTokenClient";
import type { LiveConnections } from "./useSourceConnections";

type Remembered = { available: boolean; sourceIds: ReadonlySet<string> };

const NONE: Remembered = { available: false, sourceIds: new Set() };

/**
 * Adds remembered tokens to live connections. The server keeps them, so this browser only learns which
 * sources have one, and connects those by itself when the page opens, is shown again or comes back online.
 */
export function useRememberedTokens( live: LiveConnections ): SourceConnections {
	const { connect, disconnect, reconnect } = live;
	const [ remembered, setRemembered ]      = useState( NONE );
	// Raised by every read and every change, so a list read before a change is not applied after it.
	const latest                             = useRef( 0 );
	// Always the newest one, so a new callback does not read the list again.
	const reconnectRef                       = useRef( reconnect );
	useEffect( () => {
		reconnectRef.current = reconnect;
	}, [ reconnect ] );

	const _update = useCallback( ( sourceId: string, kept: boolean ) => {
		latest.current++;
		setRemembered( ( previous ) => {
			const sourceIds = new Set( previous.sourceIds );
			if ( kept ) {
				sourceIds.add( sourceId );
			} else {
				sourceIds.delete( sourceId );
			}
			return { ...previous, sourceIds };
		} );
	}, [] );

	const load = useCallback( () => {
		const read = ++latest.current;
		void listRememberedSources().then( ( sources ) => {
			if ( read !== latest.current || sources === null ) {
				return;
			}
			if ( sources === "off" ) {
				setRemembered( NONE );
				return;
			}
			setRemembered( { available: true, sourceIds: new Set( sources ) } );
			for ( const sourceId of sources ) {
				void reconnectRef.current( sourceId, () => _update( sourceId, false ) );
			}
		} );
	}, [ _update ] );

	useEffect( () => {
		function loadWhenShown() {
			if ( document.visibilityState === "visible" ) {
				load();
			}
		}
		load();
		document.addEventListener( "visibilitychange", loadWhenShown );
		window.addEventListener( "online", loadWhenShown );
		return () => {
			latest.current++;
			document.removeEventListener( "visibilitychange", loadWhenShown );
			window.removeEventListener( "online", loadWhenShown );
		};
	}, [ load ] );

	const remember = useCallback(
		async ( sourceId: string, token: string ) => {
			const result = await rememberSourceToken( sourceId, token.trim() );
			if ( result === "signedOut" ) {
				return result;
			}
			// After a lost answer the server may hold the token, so it counts as remembered and can be forgotten.
			_update( sourceId, true );
			if ( result === "saved" ) {
				connect( sourceId, REMEMBERED_TOKEN, () => _update( sourceId, false ) );
			}
			return result;
		},
		[ connect, _update ]
	);

	const forget = useCallback(
		async ( sourceId: string ) => {
			if ( !( await forgetSourceToken( sourceId ) ) ) {
				return false;
			}
			_update( sourceId, false );
			disconnect( sourceId );
			return true;
		},
		[ disconnect, _update ]
	);

	return useMemo(
		() => ( { ...live, remembered: { ...remembered, remember, forget } } ),
		[ live, remembered, remember, forget ]
	);
}
