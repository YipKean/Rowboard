"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { REMEMBERED_TOKEN, type SourceConnections } from "@/lib/datasets/contracts";
import { pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { forgetSourceToken, listRememberedSources, rememberSourceToken } from "./rememberedTokenClient";
import type { LiveConnections } from "./useSourceConnections";

type Remembered = {
	available: boolean;
	sourceIds: ReadonlySet<string>;
	uncertainIds: ReadonlySet<string>;
	refusedIds: ReadonlySet<string>;
};

const NONE: Remembered = {
	available: false,
	sourceIds: new Set(),
	uncertainIds: new Set(),
	refusedIds: new Set(),
};

/** Connects remembered sources on open, on return to the tab and on coming back online. */
export function useRememberedTokens( live: LiveConnections ): SourceConnections {
	const { connect, disconnect, reconnect } = live;
	const [ remembered, setRemembered ]      = useState( NONE );
	const snapshot                           = useRef( NONE );
	const listStatus                         = useRef<"unknown" | "ready" | "off">( "unknown" );
	const mutations                          = useRef( 0 );
	// A list or reconnect probe must not apply once there is a newer read or manual change.
	const latest                             = useRef( 0 );
	const probeRead                          = useRef( 0 );
	const changed                            = useRef( new Map<string, number>() );
	const reconnectRef                       = useRef( reconnect );
	useEffect( () => {
		reconnectRef.current = reconnect;
	}, [ reconnect ] );

	const _publish = useCallback( ( next: Remembered ) => {
		snapshot.current = next;
		setRemembered( next );
	}, [] );

	const _update = useCallback(
		( sourceId: string, status: "saved" | "uncertain" | "lost" | "removed" ) => {
			const sourceIds    = new Set( snapshot.current.sourceIds );
			const uncertainIds = new Set( snapshot.current.uncertainIds );
			const refusedIds   = new Set( snapshot.current.refusedIds );
			if ( status !== "uncertain" ) {
				sourceIds.delete( sourceId );
			}
			if ( status !== "lost" ) {
				uncertainIds.delete( sourceId );
			}
			refusedIds.delete( sourceId );
			if ( status === "saved" ) {
				sourceIds.add( sourceId );
			} else if ( status === "uncertain" ) {
				uncertainIds.add( sourceId );
			} else if ( status === "lost" ) {
				refusedIds.add( sourceId );
			}
			_publish( { ...snapshot.current, sourceIds, uncertainIds, refusedIds } );
		},
		[ _publish ]
	);

	const load = useCallback( () => {
		if ( mutations.current ) {
			return;
		}
		const read         = ++latest.current;
		probeRead.current  = read;
		listStatus.current = "unknown";
		void listRememberedSources().then( ( listed ) => {
			if ( read !== latest.current || listed === null ) {
				return;
			}
			if ( listed === "off" ) {
				listStatus.current = "off";
				_publish( NONE );
				return;
			}
			const { sources, refused } = listed;
			listStatus.current         = "ready";
			_publish( {
				available: true,
				sourceIds: new Set( sources ),
				uncertainIds: snapshot.current.uncertainIds,
				refusedIds: new Set( refused ),
			} );
			for ( const sourceId of new Set( [ ...sources, ...refused ] ) ) {
				void reconnectRef.current(
					sourceId,
					refused.includes( sourceId ),
					() => _update( sourceId, "lost" ),
					() => read === probeRead.current && ( changed.current.get( sourceId ) ?? 0 ) <= read
				);
			}
		} );
	}, [ _publish, _update ] );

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
			probeRead.current = ++latest.current;
			document.removeEventListener( "visibilitychange", loadWhenShown );
			window.removeEventListener( "online", loadWhenShown );
		};
	}, [ load ] );

	const remember = useCallback(
		async ( sourceId: string, token: string ) => {
			changed.current.set( sourceId, ++latest.current );
			mutations.current++;
			const result = await rememberSourceToken( sourceId, token.trim() );
			mutations.current--;
			if ( result === "signedOut" ) {
				return result;
			}
			_update( sourceId, result === "saved" ? "saved" : "uncertain" );
			if ( result === "saved" ) {
				connect( sourceId, REMEMBERED_TOKEN, () => _update( sourceId, "lost" ) );
			}
			return result;
		},
		[ connect, _update ]
	);

	const forget = useCallback(
		async ( sourceId: string ) => {
			changed.current.set( sourceId, ++latest.current );
			mutations.current++;
			const forgotten = await forgetSourceToken( sourceId );
			mutations.current--;
			if ( !forgotten ) {
				return false;
			}
			_update( sourceId, "removed" );
			disconnect( sourceId );
			return true;
		},
		[ disconnect, _update ]
	);

	const forgetIfNeeded = useCallback(
		async ( sourceId: string ) => {
			if ( listStatus.current === "off" || pageWorkspaceScope().kind !== "account" ) {
				return true;
			}
			const { sourceIds, uncertainIds, refusedIds } = snapshot.current;
			if (
				listStatus.current === "unknown" ||
				sourceIds.has( sourceId ) ||
				uncertainIds.has( sourceId ) ||
				refusedIds.has( sourceId )
			) {
				return forget( sourceId );
			}
			return true;
		},
		[ forget ]
	);

	return useMemo(
		() => ( {
			...live,
			remembered: {
				available: remembered.available,
				sourceIds: new Set( [ ...remembered.sourceIds, ...remembered.uncertainIds ] ),
				remember,
				forget,
				forgetIfNeeded,
			},
		} ),
		[ live, remembered, remember, forget, forgetIfNeeded ]
	);
}
