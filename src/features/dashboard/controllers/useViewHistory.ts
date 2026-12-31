"use client";

// Undo view change and the version each view had when this page opened it: both in memory only.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import { ViewHistory } from "./viewHistory";

type Options = {
	drafts: Readonly<Record<string, DashboardViewConfig>>;
	// The saved views the page shows, stand-ins included, and the ids among them that are really saved.
	saved: DashboardViewConfig[];
	persisted: ReadonlySet<string>;
	hydrated: boolean;
	offline: boolean;
	onEdit: ( listener: ( id: string ) => void ) => () => void;
};

export function useViewHistory( { drafts, saved, persisted, hydrated, offline, onEdit }: Options ) {
	const [ history ]           = useState( () => new ViewHistory() );
	const undoable              = useSyncExternalStore( history.subscribe, history.undoable, history.undoable );
	// null for a view this page made: it had no version when the page opened.
	const [ opened, setOpened ] = useState<ReadonlyMap<string, DashboardViewConfig | null>>( () => new Map() );

	// A stand-in shown because the views could not be read is not what any view opened with.
	const met = hydrated
		? saved.filter( ( view ) => !opened.has( view.id ) && ( persisted.has( view.id ) || !offline ) )
		: [];
	if ( met.length ) {
		setOpened( ( current ) => new Map( [ ...current, ...met.map( ( view ) => [ view.id, view ] as const ) ] ) );
	}

	useEffect( () => onEdit( history.edited ), [ history, onEdit ] );
	useEffect( () => {
		if ( hydrated ) {
			history.observe( drafts, Date.now() );
		}
	}, [ history, hydrated, drafts ] );

	const undo = useCallback( ( view: DashboardViewConfig ) => history.undo( view ), [ history ] );
	const made = useCallback( ( id: string ) => setOpened( ( current ) => new Map( current ).set( id, null ) ), [] );

	return { undoable, undo, opened, made };
}
