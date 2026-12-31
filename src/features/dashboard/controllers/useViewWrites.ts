"use client";

// Saving and deleting from the page: takes what a write needs from the drafts, puts its answer back on screen,
// and keeps the views that another device changed paused until the user chooses.
import { useState, useSyncExternalStore, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useTranslations } from "next-intl";
import {
	DASHBOARD_CONFIG_VERSION,
	parseDashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { newId } from "@/lib/newId";
import { asNewView } from "../model/restoreView";
import type { SaveConflict, WrittenView } from "../model/viewSave";
import { canOpenView, sameView } from "../model/viewStructure";
import {
	ViewForbiddenError,
	ViewNetworkError,
	ViewResponseError,
	ViewSignedOutError,
	ViewUpdateRequiredError,
} from "../persistence/viewConfigStorage";
import type { PinnedViews } from "./usePinnedViews";
import type { SendOutcome } from "./viewAutosave";
import type { useWorkingCopies } from "./useWorkingCopies";
import type { KnownViews, SaveResult, ViewCapture, ViewWriter } from "./viewWriter";

/** Why writing stopped for this page. */
export type StopReason = "viewUpdateRequired" | "viewSaveUnreadable";

type SaveError =
	| StopReason
	| "viewNameRequired"
	| "invalidView"
	| "viewSaveFailed"
	| "viewSaveBusy"
	| "viewSaveSignedOut"
	| "viewSaveForbidden"
	| "viewDeleteFailed"
	| "viewDeleteChanged"
	| "viewDeleteLast"
	| "viewDeleteBusy";

type SaveNotice =
	| "offlineDraftSaved"
	| "viewSaved"
	| "viewSavedServer"
	| "viewDeleted"
	| "viewUpToDate"
	| "viewCacheWarning"
	| "viewChangedElsewhere"
	| "viewDeletedElsewhere";

/** A view whose edit is kept here and not sent, until the user says what to do with it. */
export type ViewConflict = { id: string; name: string; reason: SaveConflict };

/** The copy's name, or why it could not be saved. */
export type CopyResult = { name: string } | { error: string };

const REFUSED_DELETES = {
	changed: "viewDeleteChanged",
	last: "viewDeleteLast",
	busy: "viewDeleteBusy",
} as const;

export function useSaveMessages() {
	const [ saveError, setSaveError ]   = useState<SaveError | "">( "" );
	const [ saveNotice, setSaveNotice ] = useState<SaveNotice | "">( "" );
	return { saveError, setSaveError, saveNotice, setSaveNotice };
}

/** What the writes read from the page and change on it. */
export type ViewPage = {
	datasets: DatasetDefinition[];
	hydrated: boolean;
	drafts: Readonly<Record<string, DashboardViewConfig>>;
	// The saved views the page shows, stand-ins included, and the ids among them that are really saved.
	saved: DashboardViewConfig[];
	persisted: ReadonlySet<string>;
	viewIds: string[];
	recentIds: string[];
	activeViewId: string;
	// The view on screen, as it would be saved.
	activeView: DashboardViewConfig;
	canDelete: boolean;
	signedOut: boolean;
	fallbackCopyId: string | null;
	reconcile: ( view: DashboardViewConfig ) => DashboardViewConfig;
	copies: Pick<ReturnType<typeof useWorkingCopies>, "baseOf" | "holds" | "saved" | "drop">;
	pins: PinnedViews;
	messages: ReturnType<typeof useSaveMessages>;
	// Counts what the user did, so a late answer says nothing about something else.
	actionVersion: RefObject<number>;
	activeViewIdRef: RefObject<string>;
	draftsRef: RefObject<Readonly<Record<string, DashboardViewConfig>>>;
	setDraftViews: Dispatch<SetStateAction<Record<string, DashboardViewConfig>>>;
	setActiveViewId: Dispatch<SetStateAction<string>>;
	setRecentIds: Dispatch<SetStateAction<string[]>>;
	setSignedOut: Dispatch<SetStateAction<boolean>>;
	setOffline: ( offline: boolean ) => void;
	selectView: ( id: string ) => void;
	/** Shows a saved document; returns the views now shown as saved. */
	adopt: ( views: KnownViews, written?: WrittenView ) => DashboardViewConfig[];
	stop: ( reason: StopReason ) => void;
	retain: ( view: DashboardViewConfig, base: DashboardViewConfig, revision: string ) => Promise<boolean>;
};

// The view as it saves: checked against this device's datasets. Null when it is invalid.
function _savable( view: DashboardViewConfig, datasets: DatasetDefinition[] ) {
	const config = parseDashboardConfig(
		{ version: DASHBOARD_CONFIG_VERSION, activeViewId: view.id, views: [ view ] },
		datasets
	);
	return config?.views[ 0 ] ?? null;
}

function _saveFailure( error: unknown, fallback: SaveError ): SaveError {
	if ( error instanceof ViewSignedOutError ) {
		return "viewSaveSignedOut";
	}
	if ( error instanceof ViewUpdateRequiredError ) {
		return "viewUpdateRequired";
	}
	if ( error instanceof ViewResponseError ) {
		return "viewSaveUnreadable";
	}
	return error instanceof ViewForbiddenError ? "viewSaveForbidden" : fallback;
}

// A refused session keeps the page signed out; any other refusal means the server took the session; a
// request that never got an answer says nothing new.
function _stillSignedOut( error: unknown, current: boolean ) {
	if ( error instanceof ViewSignedOutError ) {
		return true;
	}
	const answered =
		error instanceof ViewForbiddenError ||
		error instanceof ViewUpdateRequiredError ||
		error instanceof ViewResponseError;
	return answered ? false : current;
}

function _savedNotice( { store }: KnownViews ): SaveNotice {
	if ( store.cacheWarning ) {
		return "viewCacheWarning";
	}
	return store.mode === "server" ? "viewSavedServer" : "viewSaved";
}

function _without<T>( map: ReadonlyMap<string, T>, ids: string[] ) {
	const next = new Map( map );
	ids.forEach( ( id ) => next.delete( id ) );
	return next;
}

export function useViewWrites( writer: ViewWriter, page: ViewPage ) {
	const t                                                             = useTranslations( "dashboard.workspace" );
	const [ paused, setPaused ]                                         = useState<ReadonlyMap<string, SaveConflict>>( () => new Map() );
	const saving                                                        = useSyncExternalStore( writer.subscribe, writer.busy, () => false );
	const { activeViewId, activeView, copies, drafts, persisted, pins } = page;
	const { setSaveError, setSaveNotice }                               = page.messages;
	const canOpen                                                       = ( view: DashboardViewConfig ) => canOpenView( view, page.datasets );
	const savedView                                                     = ( id: string ) => page.saved.find( ( view ) => view.id === id );

	// A paused view that matches its saved one again, or whose draft is gone, has nothing left to choose.
	const settled = [ ...paused.keys() ].filter( ( id ) => {
		const draft = drafts[ id ];
		const saved = savedView( id );
		return !draft || ( !!saved && JSON.stringify( page.reconcile( draft ) ) === JSON.stringify( saved ) );
	} );
	if ( settled.length ) {
		setPaused( ( current ) => _without( current, settled ) );
	}

	function _pause( id: string, reason: SaveConflict ) {
		setPaused( ( current ) => new Map( current ).set( id, reason ) );
	}

	function _capture( id: string, draft: DashboardViewConfig, view: DashboardViewConfig ): ViewCapture {
		const tracked = copies.baseOf( id );
		const saved   = ( persisted.has( id ) && savedView( id ) ) || null;
		return {
			id,
			draft,
			view,
			base: tracked === undefined ? saved : tracked,
			standIns: page.saved.filter( ( item ) => !persisted.has( item.id ) ),
			spareId: page.fallbackCopyId ?? newId( "view" ),
			mark: writer.mark( id ),
		};
	}

	function _noteFailure( error: unknown ) {
		page.setSignedOut( ( current ) => _stillSignedOut( error, current ) );
		if ( error instanceof ViewUpdateRequiredError ) {
			page.stop( "viewUpdateRequired" );
		}
		if ( error instanceof ViewResponseError ) {
			page.stop( "viewSaveUnreadable" );
		}
	}

	function _noteAnswer() {
		page.setOffline( false );
		page.setSignedOut( false );
	}

	// The draft that was sent becomes the saved form, so a view just saved never compares as unsaved.
	function _showSaved( capture: ViewCapture, result: Extract<SaveResult, { kind: "saved" }> ) {
		const { view, views } = result;
		const shown           = page.adopt( views, { from: capture.id, captured: capture.draft, saved: view } );
		const saved           = shown.find( ( item ) => item.id === view.id ) ?? view;
		copies.saved( capture.id, saved, views.store.mode === "server" ? views.store.revision : "" );
		setPaused( ( current ) => _without( current, [ capture.id ] ) );
		if ( view.id !== capture.id ) {
			pins.alsoPin( capture.id, view.id );
			page.setActiveViewId( ( current ) => ( current === capture.id ? view.id : current ) );
			page.setRecentIds( ( current ) => current.map( ( id ) => ( id === capture.id ? view.id : id ) ) );
		}
		return shown;
	}

	/**
	 * Saves one captured view and shows what came back. A view another device changed is paused if the user
	 * edited it, and otherwise follows the newer version. Says nothing itself, so autosave can use it.
	 */
	async function saveCapture( capture: ViewCapture ) {
		try {
			const result = await writer.save( capture, canOpen, page.signedOut );
			if ( result.kind === "gone" ) {
				return { ...result, shown: page.saved };
			}
			if ( result.answered ) {
				_noteAnswer();
			}
			if ( result.kind === "saved" ) {
				return { ...result, shown: _showSaved( capture, result ) };
			}
			const shown  = result.answered ? page.adopt( result.views ) : page.saved;
			if ( result.kind === "conflict" && copies.holds( capture.id ) ) {
				_pause( capture.id, result.reason );
			}
			return { ...result, shown };
		} catch ( error ) {
			_noteFailure( error );
			throw error;
		}
	}

	function _announce( id: string, result: Awaited<ReturnType<typeof saveCapture>> ) {
		setSaveError( result.kind === "busy" ? "viewSaveBusy" : "" );
		if ( result.kind === "saved" ) {
			setSaveNotice( _savedNotice( result.views ) );
		}
		if ( result.kind === "conflict" && !copies.holds( id ) ) {
			setSaveNotice( result.reason === "deleted" ? "viewDeletedElsewhere" : "viewChangedElsewhere" );
		}
	}

	// A saved view edited while the server cannot be reached is kept for review, and the view shows the saved one.
	async function _keptOffline( error: unknown, capture: ViewCapture ) {
		const { mode, revision } = writer.known().store;
		const saved              = savedView( capture.id );
		const draftable          = error instanceof ViewNetworkError && mode === "server" && !page.signedOut;
		if ( !draftable || !saved || !capture.base || !persisted.has( capture.id ) ) {
			return false;
		}
		if ( !( await page.retain( capture.view, capture.base, revision ) ) ) {
			return false;
		}
		page.setDraftViews( ( previous ) =>
			previous[ capture.id ] === capture.draft ? { ...previous, [ capture.id ]: saved } : previous
		);
		return true;
	}

	async function saveView() {
		if ( !page.hydrated || paused.has( activeViewId ) ) {
			return;
		}
		setSaveNotice( "" );
		const version = page.actionVersion.current;
		const name    = activeView.name.trim();
		if ( !name ) {
			setSaveError( "viewNameRequired" );
			return;
		}
		const view    = _savable( { ...activeView, name }, page.datasets );
		if ( !view ) {
			setSaveError( "invalidView" );
			return;
		}
		const capture = _capture( activeViewId, drafts[ activeViewId ] ?? activeView, view );
		try {
			const result = await saveCapture( capture );
			if ( page.actionVersion.current === version ) {
				_announce( capture.id, result );
			}
		} catch ( error ) {
			const kept = await _keptOffline( error, capture );
			if ( page.actionVersion.current !== version ) {
				return;
			}
			setSaveError( kept ? "" : _saveFailure( error, "viewSaveFailed" ) );
			if ( kept ) {
				setSaveNotice( "offlineDraftSaved" );
			}
		}
	}

	/** Sends one view's unsent edit for autosave: nothing is asked, and only the outcome comes back. */
	async function sendView( id: string ): Promise<SendOutcome> {
		if ( paused.has( id ) ) {
			return "conflict";
		}
		const draft  = drafts[ id ];
		const saved  = savedView( id );
		if ( !draft || !copies.holds( id ) || ( saved && sameView( draft, saved ) ) ) {
			return "sent";
		}
		if ( !draft.name.trim() ) {
			return "nameRequired";
		}
		// Sent as typed. Cleaning it up here could drop settings whose review data is only not loaded yet,
		// and trimming the name would move the cursor of someone still typing it.
		const view   = _savable( draft, page.datasets );
		if ( !view ) {
			return "rejected";
		}
		const result = await saveCapture( _capture( id, draft, view ) );
		if ( result.kind === "busy" ) {
			return "failed";
		}
		if ( result.kind === "saved" && page.activeViewIdRef.current === id ) {
			setSaveError( "" );
			setSaveNotice( result.views.store.cacheWarning ? "viewCacheWarning" : "viewUpToDate" );
		}
		return result.kind === "conflict" ? "conflict" : "sent";
	}

	// The saved view the user saw: what their edit started from, or what is saved now once they were told of a
	// change. A view whose id another device took is not theirs to delete.
	function _seen( id: string ) {
		const reason = paused.get( id );
		if ( reason === "idTaken" ) {
			return drafts[ id ] ?? null;
		}
		const now    = ( persisted.has( id ) && savedView( id ) ) || null;
		return reason ? now : ( copies.baseOf( id ) ?? now );
	}

	function _forget( id: string ) {
		copies.drop( id );
		pins.unpin( id );
		setPaused( ( current ) => _without( current, [ id ] ) );
		page.setDraftViews( ( previous ) => {
			const next = { ...previous };
			delete next[ id ];
			return next;
		} );
		page.setRecentIds( ( current ) => current.filter( ( item ) => item !== id ) );
	}

	/** True when the question the user was asked is answered: deleted, or refused until they ask again. */
	async function deleteView() {
		if ( !page.hydrated || !page.canDelete ) {
			return false;
		}
		const id        = activeViewId;
		const remaining = page.viewIds.filter( ( item ) => item !== id );
		const next      = page.recentIds.find( ( item ) => remaining.includes( item ) ) ?? remaining[ 0 ];
		const version   = page.actionVersion.current;
		try {
			const capture = { id, seen: _seen( id ), preferred: next, mark: writer.mark( id ) };
			const result  = await writer.remove( capture, canOpen, page.signedOut );
			if ( result.answered ) {
				_noteAnswer();
				page.adopt( result.views );
			}
			const same    = page.actionVersion.current === version;
			if ( result.kind !== "deleted" ) {
				if ( result.kind === "changed" && copies.holds( id ) && !paused.has( id ) ) {
					_pause( id, "changed" );
				}
				if ( same ) {
					setSaveNotice( "" );
					setSaveError( REFUSED_DELETES[ result.kind ] );
				}
				return result.kind !== "busy";
			}
			_forget( id );
			if ( same && page.activeViewIdRef.current === id ) {
				page.selectView( next );
				setSaveNotice( result.views.store.cacheWarning ? "viewCacheWarning" : "viewDeleted" );
			}
			return true;
		} catch ( error ) {
			_noteFailure( error );
			if ( page.actionVersion.current === version ) {
				setSaveError( _saveFailure( error, "viewDeleteFailed" ) );
				setSaveNotice( "" );
			}
			return false;
		}
	}

	// Lets go of a paused edit: the view shows `newer`, or leaves when another device deleted it.
	function _release( id: string, newer: DashboardViewConfig | undefined ) {
		if ( !newer ) {
			_forget( id );
			return;
		}
		copies.drop( id );
		setPaused( ( current ) => _without( current, [ id ] ) );
		page.setDraftViews( ( previous ) => ( { ...previous, [ id ]: newer } ) );
	}

	/** Saves the paused edit as a new view. The original then shows the newer version. */
	async function keepMine( id: string ): Promise<CopyResult> {
		const draft   = drafts[ id ];
		const name    = draft?.name.trim();
		if ( !draft || !name ) {
			return { error: t( "viewNameRequired" ) };
		}
		const copy    = _savable( page.reconcile( asNewView( draft, t( "viewCopy", { name } ) ) ), page.datasets );
		if ( !copy ) {
			return { error: t( "invalidView" ) };
		}
		const version = page.actionVersion.current;
		try {
			// Only the copy is written: keeping an edit never brings a built-in view back.
			const result = await saveCapture( { ..._capture( copy.id, copy, copy ), standIns: [] } );
			if ( result.kind !== "saved" ) {
				return { error: t( result.kind === "busy" ? "viewSaveBusy" : "viewSaveFailed" ) };
			}
			pins.alsoPin( id, copy.id );
			// An edit made while the copy was saving is still only here, so it stays paused.
			if ( page.draftsRef.current[ id ] === draft ) {
				if ( page.activeViewIdRef.current === id && page.actionVersion.current === version ) {
					page.selectView( copy.id );
				}
				_release(
					id,
					result.shown.find( ( view ) => view.id === id )
				);
			}
			return { name: copy.name };
		} catch ( error ) {
			return { error: t( _saveFailure( error, "viewSaveFailed" ) ) };
		}
	}

	const conflicts: ViewConflict[] = [ ...paused ].flatMap( ( [ id, reason ] ) => {
		const draft = drafts[ id ];
		if ( !draft ) {
			return [];
		}
		// Deleted since it was paused, or saved again under this id by a built-in view.
		const now   = persisted.has( id ) ? reason : "deleted";
		return [ { id, name: draft.name, reason: now } ];
	} );
	const active                    = conflicts.find( ( conflict ) => conflict.id === activeViewId );

	return {
		saveView,
		sendView,
		deleteView,
		conflicts,
		keepMine,
		takeNewer: ( id: string ) => _release( id, savedView( id ) ),
		// Why the view on screen is not being sent; empty when it can be.
		pausedReason: active
			? t( active.reason === "deleted" ? "viewPausedDeleted" : "viewPausedChanged" )
			: "",
		saving,
	};
}
