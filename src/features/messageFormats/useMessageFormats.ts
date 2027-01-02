"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DEMO_APP, demoMessage } from "@/lib/demo/demoMessage";
import { activateFormats } from "@/lib/messageFormats/apply";
import { parseBuiltInSets, type BuiltInSet } from "@/lib/messageFormats/builtInSets";
import { DEMO_SOURCE_ID } from "@/lib/datasets/liveSources";
import type { Change } from "@/lib/messageFormats/changes";
import { EMPTY_FORMATS } from "@/lib/messageFormats/document";
import type { FormatDesk } from "@/lib/messageFormats/recentMessages";
import {
	isFormatsEvent,
	loadFormats,
	saveFormats,
	type LoadedFormats,
	type SaveProblem,
} from "./formatStorage";

const NOT_LOADED: LoadedFormats = {
	place: "server",
	document: EMPTY_FORMATS,
	revision: "",
	readOnly: "offline",
};

async function _builtInSets(): Promise<BuiltInSet[]> {
	try {
		const response = await fetch( "/api/message-formats/built-in", { cache: "no-store" } );
		return ( response.ok && parseBuiltInSets( await response.json() ) ) || [];
	} catch {
		return [];
	}
}

/** The formats of this workspace, kept on `desk` for the live sources to read with. */
export function useMessageFormats( desk: FormatDesk ) {
	const [ loaded, setLoaded ] = useState( NOT_LOADED );
	const [ ready, setReady ]   = useState( false );
	const [ sets, setSets ]     = useState<BuiltInSet[]>( [] );
	const latest                = useRef( NOT_LOADED );
	const queue                 = useRef<Promise<unknown>>( Promise.resolve() );

	const adopt = useCallback(
		( next: LoadedFormats ) => {
			// The same formats keep their identity, so nothing reloads for a refresh that changed nothing.
			const same     = JSON.stringify( next.document ) === JSON.stringify( latest.current.document );
			latest.current = same ? { ...next, document: latest.current.document } : next;
			if ( !same ) {
				// Before the state, because tables start reading in the same commit.
				desk.use( activateFormats( next.document ) );
			}
			if ( next.demo && !desk.recent().messages.some( ( message ) => message.sourceId === DEMO_SOURCE_ID ) ) {
				desk.add( [ demoMessage() ], [ DEMO_APP ] );
			}
			setLoaded( latest.current );
		},
		[ desk ]
	);

	// One at a time, so a refresh that started before a save cannot bring back the older copy after it.
	const inTurn = useCallback( <Result>( work: () => Promise<Result> ) => {
		const result  = queue.current.then( work );
		queue.current = result.catch( () => undefined );
		return result;
	}, [] );

	const refresh = useCallback(
		() =>
			inTurn( async () => {
				adopt( await loadFormats() );
				setReady( true );
			} ),
		[ adopt, inTurn ]
	);

	const change = useCallback(
		( make: Change ): Promise<SaveProblem | null> =>
			inTurn( async () => {
				const result = await saveFormats( latest.current, make );
				if ( !result.ok ) {
					if ( result.problem === "changedElsewhere" || result.problem === "fieldTypeChanged" ) {
						adopt( await loadFormats() );
					}
					return result.problem;
				}
				adopt( result.loaded );
				return null;
			} ),
		[ adopt, inTurn ]
	);

	useEffect( () => {
		let active      = true;
		void refresh();
		void _builtInSets().then( ( next ) => active && setSets( next ) );
		const onStorage = ( event: StorageEvent ) => {
			if ( isFormatsEvent( event ) ) {
				void refresh();
			}
		};
		window.addEventListener( "storage", onStorage );
		window.addEventListener( "online", refresh );
		return () => {
			active = false;
			window.removeEventListener( "storage", onStorage );
			window.removeEventListener( "online", refresh );
		};
	}, [ refresh ] );

	return { ...loaded, ready, sets, refresh, change };
}

export type MessageFormats = ReturnType<typeof useMessageFormats>;
