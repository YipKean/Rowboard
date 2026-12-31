"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { SessionState } from "@/lib/session/session";
import { asNewView, restoresInPlace } from "../model/restoreView";
import { canOpenView, validatedView } from "../model/viewStructure";
import { isRememberedViewer } from "../persistence/offlineViewDrafts";
import {
	hasViewWorkingCopy,
	holdViewWriter,
	removeViewWorkingCopy,
	type ViewWorkingCopy,
	type WorkingCopyRef,
} from "../persistence/viewWorkingCopy";
import { useLeftViewCopies } from "./useLeftViewCopies";
import { WorkingCopyKeeper } from "./workingCopyKeeper";

export type LeftViewCopy  = ViewWorkingCopy & { usable: boolean };
/** How a kept view came back: under its own id, as a new view called `name`, or not at all. */
export type RestoreResult = { kind: "restored" | "copied" | "gone"; name: string };

type Options = {
	datasets: DatasetDefinition[];
	drafts: Readonly<Record<string, DashboardViewConfig>>;
	// The saved views the page shows, stand-ins included.
	shown: DashboardViewConfig[];
	persisted: ReadonlySet<string>;
	hidden: DashboardViewConfig[];
	revision: string;
	session: SessionState;
	hydrated: boolean;
	// False while restoring would act on views or review data that are not in yet.
	listable: boolean;
	copyName: ( name: string ) => string;
	/** Puts a restored view in the page's drafts and selects it. */
	open: ( view: DashboardViewConfig ) => void;
	/** A copy that can go back in place does so by itself. */
	autoRestore: boolean;
	/** Puts a view restored by itself in the page's drafts; the view on screen stays. */
	place: ( view: DashboardViewConfig ) => void;
};

export function isViewer( session: SessionState ) {
	if ( session.status === "signedIn" ) {
		return session.role === "viewer";
	}
	return session.status === "unavailable" && isRememberedViewer();
}

// What this page has under a kept view's id.
function _viewsHere(
	id: string,
	{ drafts, shown, persisted, hidden }: Pick<Options, "drafts" | "shown" | "persisted" | "hidden">
) {
	const current = shown.find( ( view ) => view.id === id );
	return {
		draft: drafts[ id ],
		shown: current,
		saved: persisted.has( id ) ? current : undefined,
		hidden: hidden.some( ( view ) => view.id === id ),
	};
}

/** Keeps a copy of every view this page edits and has not saved, and offers those closed pages left. */
export function useWorkingCopies( options: Options ) {
	const { datasets, drafts, shown, persisted, hidden, revision, session, hydrated } = options;
	const [ keeper ]                                                                  = useState( () => new WorkingCopyKeeper() );
	const outcomes                                                                    = useSyncExternalStore( keeper.subscribe, keeper.outcomes, keeper.outcomes );
	// Queued as state, so an id can move while the page renders.
	const [ moves, setMoves ]                                                         = useState<[string, string][]>( [] );
	const moved                                                                       = useRef( 0 );
	const viewer                                                                      = isViewer( session );
	// Until the session is read, a viewer cannot be told from an editor. Touched views wait.
	const known                                                                       = hydrated && session.status !== "loading";
	const saved                                                                       = useMemo(
		() => [ ...shown.filter( ( view ) => persisted.has( view.id ) ), ...hidden ],
		[ shown, persisted, hidden ]
	);
	const left                                                                        = useLeftViewCopies( known && !viewer && options.listable, saved );

	useEffect( () => {
		for ( const [ from, to ] of moves.slice( moved.current ) ) {
			keeper.move( from, to );
		}
		moved.current = moves.length;
		if ( known ) {
			keeper.sync( { drafts, shown, persisted, revision, mayKeep: !viewer } );
		}
	}, [ keeper, moves, known, viewer, drafts, shown, persisted, revision ] );

	const { autoRestore, place }   = options;
	const { copies: listed, take } = left;
	// The newest copy met of each view. Only that one may go back by itself.
	const newest                   = useRef( new Map<string, ViewWorkingCopy>() );
	// After the sync above: a copy taken over must not be compared with the draft it is about to replace.
	useEffect( () => {
		// Without Web Locks the page that wrote a copy may still be open.
		if ( !autoRestore || !navigator.locks ) {
			return;
		}
		for ( const copy of listed ) {
			const { id }  = copy.view;
			const met     = newest.current.get( id );
			if ( met && met.editId !== copy.editId && copy.savedAt <= met.savedAt ) {
				continue;
			}
			newest.current.set( id, copy );
			// A blank name or column label cannot be saved, so that copy waits to be looked at.
			const savable = !!validatedView( copy.view ) && canOpenView( copy.view, datasets );
			const here    = _viewsHere( id, { drafts, shown, persisted, hidden } );
			if ( savable && restoresInPlace( copy.base, here ) && hasViewWorkingCopy( copy ) ) {
				keeper.adopt( id, copy.base, revision, { key: copy.key, editId: copy.editId } );
				take( copy );
				place( copy.view );
			}
		}
	}, [ autoRestore, datasets, drafts, hidden, keeper, listed, persisted, place, revision, shown, take ] );

	useEffect( () => {
		void holdViewWriter();
		function onStorage( event: StorageEvent ) {
			if ( event.newValue === null ) {
				keeper.recover( event.key );
			}
		}
		window.addEventListener( "storage", onStorage );
		return () => window.removeEventListener( "storage", onStorage );
	}, [ keeper ] );

	const move = useCallback( ( from: string, to: string ) => {
		setMoves( ( current ) => [ ...current, [ from, to ] ] );
	}, [] );

	function restore( copy: ViewWorkingCopy ): RestoreResult {
		const { id, name } = copy.view;
		if ( !hasViewWorkingCopy( copy ) ) {
			void left.refresh();
			return { kind: "gone", name };
		}
		const inPlace      = restoresInPlace( copy.base, _viewsHere( id, { drafts, shown, persisted, hidden } ) );
		const newName      = name.trim() ? options.copyName( name ) : name;
		const view         = inPlace ? copy.view : asNewView( copy.view, newName );
		keeper.adopt( view.id, inPlace ? copy.base : null, revision, { key: copy.key, editId: copy.editId } );
		left.take( copy );
		options.open( view );
		return inPlace ? { kind: "restored", name } : { kind: "copied", name: newName };
	}

	// Only the generation that was shown: a page that is still open may have stored a newer one.
	function discard( refs: readonly WorkingCopyRef[] ) {
		for ( const ref of refs ) {
			removeViewWorkingCopy( ref );
			left.take( ref );
		}
		void left.refresh();
	}

	return {
		touch: keeper.touch,
		holds: keeper.holds,
		baseOf: keeper.baseOf,
		saved: keeper.saved,
		drop: keeper.drop,
		onEdit: keeper.onEdit,
		held: keeper.held,
		move,
		outcomes,
		panel: {
			copies: left.copies.map( ( copy ): LeftViewCopy => ( {
				...copy,
				usable: canOpenView( copy.view, datasets ),
			} ) ),
			unreadable: left.unreadable.length,
			onRestore: restore,
			onDiscard: ( copy: WorkingCopyRef ) => discard( [ copy ] ),
			onDiscardUnreadable: () => discard( left.unreadable ),
		},
	};
}
