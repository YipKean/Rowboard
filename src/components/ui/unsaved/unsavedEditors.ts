"use client";

// The editors on the page that hold changes nothing has stored yet, so leaving or signing out can ask first.
import { createContext, useContext, useId, useLayoutEffect, useSyncExternalStore } from "react";
import { ModalPresenceContext } from "../dialog/ModalPresence";

const PREFIX = "editor:";

export type UnsavedEditors = ReturnType<typeof createUnsavedEditors>;

export function createUnsavedEditors() {
	const changed   = new Set<string>();
	const listeners = new Set<() => void>();
	const notify    = () => listeners.forEach( ( listener ) => listener() );
	return {
		/** Records one editor as changed. Call the result when it no longer is. */
		add( id: string ) {
			changed.add( id );
			notify();
			return () => {
				changed.delete( id );
				notify();
			};
		},
		entries: () => [ ...changed ].map( ( id ) => `${ PREFIX }${ id }` ),
		any: () => changed.size > 0,
		subscribe( listener: () => void ) {
			listeners.add( listener );
			return () => {
				listeners.delete( listener );
			};
		},
	};
}

export function isEditorEntry( entry: string ) {
	return entry.startsWith( PREFIX );
}

export const UnsavedEditorsContext = createContext<UnsavedEditors | null>( null );

/**
 * Reports this mounted editor while its draft differs from what it opened with. A closing modal is
 * already committed or cancelled. Without a provider, as in the prototypes, this does nothing.
 */
export function useUnsavedEditor( changed: boolean ) {
	const editors = useContext( UnsavedEditorsContext );
	const closing = useContext( ModalPresenceContext )?.closing ?? false;
	const id      = useId();
	const unsaved = changed && !closing;
	useLayoutEffect( () => {
		if ( editors && unsaved ) {
			return editors.add( id );
		}
	}, [ editors, unsaved, id ] );
}

const _neverChanges = () => () => {};

export function useHasUnsavedEditors() {
	const editors = useContext( UnsavedEditorsContext );
	return useSyncExternalStore(
		editors?.subscribe ?? _neverChanges,
		() => editors?.any() ?? false,
		() => false
	);
}
