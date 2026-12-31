"use client";

import { useOfflineViews } from "./useOfflineViews";
import { useViewAutosave } from "./useViewAutosave";
import { useViewHistory } from "./useViewHistory";
import type { PinnedViews } from "./usePinnedViews";
import { useSaveMessages, useViewWrites, type StopReason } from "./useViewWrites";
import { isViewer, useWorkingCopies } from "./useWorkingCopies";
import { createViewWriter, type KnownViews } from "./viewWriter";
import type { SessionState } from "@/lib/session/session";
import { useTranslations } from "next-intl";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { updateRecentIds } from "@/components/view-picker/viewSelection";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import {
	defaultTableForDataset,
	tableItem,
	type DashboardConfig,
	type DashboardTableConfig,
	type DashboardViewConfig,
	type DashboardViewItem,
} from "@/lib/dashboard/contracts";
import type { DashboardReview } from "../useDashboardReview";
import { newId } from "@/lib/newId";
import { reconcileViewFields } from "../model/reconcileView";
import { losesViewEdits } from "../model/unsavedViews";
import { adoptedDrafts, type WrittenView } from "../model/viewSave";
import { sameView } from "../model/viewStructure";
import { savedAutosave, storeAutosave, watchAutosave } from "../persistence/autosavePreference";
import { withNewItemIds, withUpdatedTable } from "../model/viewItems";
import { countViewItems } from "../model/viewCounts";
import {
	canReadServerViews,
	loadViewConfig,
	resumeServerStore,
	splitByDatasets,
	type ViewStore,
} from "../persistence/viewConfigStorage";

function _ids( config: DashboardConfig | null ): ReadonlySet<string> {
	return new Set( config?.views.map( ( view ) => view.id ) );
}

export function useViewDrafts(
	datasets: DatasetDefinition[],
	definitions: ReadonlyMap<string, DatasetDefinition>,
	initialConfig: DashboardConfig,
	review: Pick<DashboardReview, "fields" | "available" | "ready">,
	session: SessionState,
	restoreReady: boolean,
	pins: PinnedViews
) {
	const messages                                               = useSaveMessages();
	const { saveError, setSaveError, saveNotice, setSaveNotice } = messages;

	const t                                     = useTranslations( "dashboard.workspace" );
	const [ savedConfig, setSavedConfig ]       = useState<DashboardConfig>( initialConfig );
	const [ draftViews, setDraftViews ]         = useState<Record<string, DashboardViewConfig>>( () =>
		Object.fromEntries( initialConfig.views.map( ( view ) => [ view.id, view ] ) )
	);
	const [ activeViewId, setActiveViewId ]     = useState( initialConfig.activeViewId );
	const [ recentIds, setRecentIds ]           = useState( [ initialConfig.activeViewId ] );
	const [ hydrated, setHydrated ]             = useState( false );
	const restored                              = useRef( false );
	const [ store, setStore ]                   = useState<ViewStore>( { mode: "local", revision: "", hiddenViews: [] } );
	const [ offline, setOffline ]               = useState( false );
	const [ signedOut, setSignedOut ]           = useState( false );
	// The one queue of this page's writes, and what it knows is saved.
	const [ writer ]                            = useState( createViewWriter );
	const [ stoppedBy, setStoppedBy ]           = useState<StopReason>( "viewUpdateRequired" );
	// Saved views that exist on the server. A display-only fallback is never one, whatever its id.
	const [ persistedIds, setPersistedIds ]     = useState<ReadonlySet<string>>( () => new Set() );
	const [ fallbackCopyId, setFallbackCopyId ] = useState<string | null>( null );
	const unsavedEditsRef                       = useRef( false );
	// The server renders the default; the browser's own choice follows at once.
	const autosaveOn                            = useSyncExternalStore( watchAutosave, savedAutosave, () => true );
	const {
		retain,
		catchUp,
		snapshot,
		panel: offlinePanel,
	} = useOfflineViews( session, hydrated, store.revision, unsavedEditsRef, writer.run, writer.watch );
	const applied                               = useRef( snapshot );
	const actionVersion                         = useRef( 0 );
	const activeViewIdRef                       = useRef( activeViewId );
	const draftsRef                             = useRef( draftViews );
	// Only someone who may save gets a closed page's edit back without asking.
	const editor                                = session.status === "off" || ( session.status === "signedIn" && session.role !== "viewer" );
	const placeRestored                         = useCallback( ( view: DashboardViewConfig ) => {
		setDraftViews( ( previous ) => ( { ...previous, [ view.id ]: view } ) );
	}, [] );
	const copies                                = useWorkingCopies( {
		datasets,
		drafts: draftViews,
		shown: savedConfig.views,
		persisted: persistedIds,
		hidden: store.hiddenViews,
		revision: store.mode === "server" ? store.revision : "",
		session,
		hydrated,
		listable: review.ready && !store.unreadable,
		copyName: ( name ) => t( "viewCopy", { name } ),
		open: _openRestored,
		autoRestore: autosaveOn && editor && !offline && !signedOut && !store.unreadable,
		place: placeRestored,
	} );
	const { touch, holds }                      = copies;
	const { restore: restorePins }              = pins;
	useEffect( () => {
		if ( !restoreReady || restored.current ) {
			return;
		}
		restored.current = true;
		void _restore();

		// The ref, not a cleanup flag, stops a second run: Strict Mode's remount must not drop the first load.
		async function _restore() {
			let next                = initialConfig;
			try {
				const loaded = await loadViewConfig( datasets );
				next         = loaded.config ?? initialConfig;
				setPersistedIds( _ids( loaded.config ) );
				if (
					!loaded.config &&
					loaded.store.hiddenViews.some( ( view ) => view.id === next.activeViewId )
				) {
					setFallbackCopyId( newId( "view" ) );
				}
				writer.know( { document: loaded.document, store: loaded.store } );
				setStore( loaded.store );
				setOffline( loaded.offline );
				setSignedOut( loaded.signedOut );
				if ( loaded.cacheWarning ) {
					setSaveNotice( "viewCacheWarning" );
				}
			} catch {
				// A malformed or unavailable store should leave a usable demo view.
			}
			setSavedConfig( next );
			setDraftViews( Object.fromEntries( next.views.map( ( view ) => [ view.id, view ] ) ) );
			activeViewIdRef.current = next.activeViewId;
			setActiveViewId( next.activeViewId );
			setRecentIds( [ next.activeViewId ] );
			restorePins( next.views.map( ( view ) => view.id ) );
			setHydrated( true );
		}
	}, [ datasets, initialConfig, restoreReady, restorePins, setSaveNotice, writer ] );

	useEffect( () => {
		if ( !hydrated || store.mode !== "server" ) {
			return;
		}
		const disconnected = () => setOffline( true );
		const connected    = () => setOffline( false );
		if ( !navigator.onLine ) {
			disconnected();
		}
		window.addEventListener( "offline", disconnected );
		window.addEventListener( "online", connected );
		return () => {
			window.removeEventListener( "offline", disconnected );
			window.removeEventListener( "online", connected );
		};
	}, [ hydrated, store.mode ] );

	// A sign-in in another tab is noticed when this one is shown again. Drafts stay, and the next save
	// uses the revision this browser last saw, so newer server views are refused as a conflict.
	useEffect( () => {
		if ( !signedOut ) {
			return;
		}
		let active = true;
		async function recheck() {
			if ( document.visibilityState !== "visible" || !( await canReadServerViews() ) || !active ) {
				return;
			}
			writer.resume();
			setStore( resumeServerStore );
			setSignedOut( false );
		}
		document.addEventListener( "visibilitychange", recheck );
		window.addEventListener( "online", recheck );
		return () => {
			active = false;
			document.removeEventListener( "visibilitychange", recheck );
			window.removeEventListener( "online", recheck );
		};
	}, [ signedOut, writer ] );

	const recovery = useMemo( () => {
		if ( !hydrated || !store.hiddenViews.length ) {
			return null;
		}
		return splitByDatasets(
			{ ...initialConfig, activeViewId: store.hiddenViews[ 0 ].id, views: store.hiddenViews },
			datasets
		);
	}, [ datasets, hydrated, initialConfig, store.hiddenViews ] );
	if ( recovery?.config ) {
		const { config, hiddenViews } = recovery;
		const recovered               = new Map( config.views.map( ( view ) => [ view.id, view ] ) );
		setSavedConfig( ( saved ) => ( {
			...saved,
			views: [ ...saved.views.filter( ( view ) => !recovered.has( view.id ) ), ...config.views ],
		} ) );
		// An edited placeholder belongs to a new, unsaved view. Only the recovered
		// server view can inherit the original id and revision.
		const fallbackId              = initialConfig.activeViewId;
		const fallback                = draftViews[ fallbackId ];
		const next                    = { ...draftViews, ...Object.fromEntries( recovered ) };
		if ( fallbackCopyId && recovered.has( fallbackId ) ) {
			if ( fallback && fallback !== savedConfig.views.find( ( item ) => item.id === fallbackId ) ) {
				next[ fallbackCopyId ] = { ...fallback, id: fallbackCopyId };
				copies.move( fallbackId, fallbackCopyId );
				pins.alsoPin( fallbackId, fallbackCopyId );
				if ( activeViewId === fallbackId ) {
					setActiveViewId( fallbackCopyId );
					setRecentIds( ( current ) => updateRecentIds( current, fallbackCopyId ) );
				}
			}
			setFallbackCopyId( null );
		}
		setDraftViews( next );
		setStore( ( current ) => ( { ...current, hiddenViews } ) );
		setPersistedIds( ( ids ) => new Set( [ ...ids, ...recovered.keys() ] ) );
	}

	useLayoutEffect( () => {
		activeViewIdRef.current = activeViewId;
	}, [ activeViewId ] );

	const activeDraft           =
		draftViews[ activeViewId ] ||
		savedConfig.views.find( ( view ) => view.id === activeViewId ) ||
		initialConfig.views[ 0 ];
	const reviewFieldsByDataset = useMemo( () => {
		const fields = new Map<string, Set<string>>();
		for ( const field of review.fields ) {
			const ids = fields.get( field.datasetId ) ?? new Set<string>();
			ids.add( field.id );
			fields.set( field.datasetId, ids );
		}
		return fields;
	}, [ review.fields ] );
	const reconcileView         = useCallback(
		( view: DashboardViewConfig ) =>
			review.available ? reconcileViewFields( view, reviewFieldsByDataset ) : view,
		[ review.available, reviewFieldsByDataset ]
	);
	const activeView            = useMemo( () => reconcileView( activeDraft ), [ activeDraft, reconcileView ] );
	const savedView             = savedConfig.views.find( ( view ) => view.id === activeViewId );
	const dirty                 = !savedView || JSON.stringify( activeView ) !== JSON.stringify( savedView );
	const hasUnsavedEdits       = Object.values( draftViews ).some( ( draft ) => {
		const saved = savedConfig.views.find( ( view ) => view.id === draft.id );
		return !saved || JSON.stringify( reconcileView( draft ) ) !== JSON.stringify( saved );
	} );
	useLayoutEffect( () => {
		unsavedEditsRef.current = hasUnsavedEdits;
		draftsRef.current       = draftViews;
	}, [ hasUnsavedEdits, draftViews ] );

	// Puts a saved document on screen. Edited drafts stay; the rest show what is saved now.
	const adoptViews = useCallback(
		( { document, store }: KnownViews, written?: WrittenView ) => {
			const { config, hiddenViews } = splitByDatasets( document, datasets );
			// With no saved view left to show, the built-in ones stand in, as on a first visit.
			const shown                   = config ?? initialConfig;
			if ( !config && hiddenViews.some( ( view ) => view.id === shown.activeViewId ) ) {
				const spare = newId( "view" );
				setFallbackCopyId( ( current ) => current ?? spare );
			}
			setStore( { ...store, hiddenViews } );
			setSavedConfig( shown );
			setPersistedIds( _ids( config ) );
			setDraftViews( ( previous ) => adoptedDrafts( previous, shown.views, holds, written ) );
			return shown.views;
		},
		[ datasets, initialConfig, holds ]
	);

	// Never advance the base revision under a different, unsubmitted edit.
	useEffect( () => {
		if ( !snapshot?.config || applied.current === snapshot ) {
			return;
		}
		applied.current               = snapshot;
		setOffline( false );
		setSignedOut( false );
		// A publish reports itself in the drafts panel, never as this view's save status.
		if ( hasUnsavedEdits || snapshot.revision === store.revision ) {
			return;
		}
		const { config, hiddenViews } = splitByDatasets( snapshot.config, datasets );
		if ( !config ) {
			return;
		}
		const read                    = { mode: "server" as const, revision: snapshot.revision, hiddenViews };
		writer.know( { document: snapshot.config, store: read } );
		// eslint-disable-next-line react-hooks/set-state-in-effect -- another check's result is taken over once
		setStore( read );
		setSavedConfig( config );
		setPersistedIds( _ids( config ) );
		setSaveNotice( ( current ) => ( current === "offlineDraftSaved" ? "" : current ) );
		// A kept view restored in this same pass is an edit, and stays.
		setDraftViews( ( previous ) => adoptedDrafts( previous, config.views, holds ) );
		if ( !config.views.some( ( view ) => view.id === activeViewIdRef.current ) ) {
			activeViewIdRef.current = config.activeViewId;
			setActiveViewId( config.activeViewId );
		}
	}, [ snapshot, hasUnsavedEdits, datasets, store.revision, setSaveNotice, writer, holds ] );

	const viewIds        = [
		...savedConfig.views.map( ( view ) => view.id ),
		...Object.keys( draftViews ).filter( ( id ) => !savedConfig.views.some( ( view ) => view.id === id ) ),
	];
	const canDeleteView  = viewIds.length > 1 && ( !savedView || savedConfig.views.length > 1 );
	const viewsForImpact = [
		...savedConfig.views.flatMap( ( saved ) => {
			const draft = draftViews[ saved.id ];
			return !draft || JSON.stringify( draft ) === JSON.stringify( saved )
				? [ { view: saved, state: "saved" as const } ]
				: [
						{ view: saved, state: "saved" as const },
						{ view: draft, state: "draft" as const },
					];
		} ),
		...Object.values( draftViews )
			.filter( ( draft ) => !savedConfig.views.some( ( item ) => item.id === draft.id ) )
			.map( ( view ) => ( { view, state: "draft" as const } ) ),
	];
	const views          = viewIds.map( ( id ) => {
		const view         = draftViews[ id ] ?? savedConfig.views.find( ( item ) => item.id === id );
		const sourceLabels = new Set(
			view?.items.flatMap( ( item ) => {
				if ( item.kind === "table" ) {
					return [ definitions.get( item.datasetId )?.label ];
				}
				if ( item.kind === "chart" ) {
					return [ definitions.get( item.config.datasetId )?.label ];
				}
				return item.cards.map( ( card ) => definitions.get( card.datasetId )?.label );
			} ) ?? []
		);
		const counts       = view ? countViewItems( view.items ) : countViewItems( [] );
		return {
			id,
			name: view?.name.trim() || t( "untitledView" ),
			description: [ ...sourceLabels ].filter( Boolean ).join( " · " ),
			tableCount: counts.tableCount,
			chartCount: counts.chartCount,
			cardCount: counts.cardCount,
			itemCount: counts.itemCount,
		};
	} );
	// The view on screen can leave: deleted on another device, or here while it was being edited.
	if ( hydrated && !viewIds.includes( activeViewId ) ) {
		const next = recentIds.find( ( id ) => viewIds.includes( id ) ) ?? viewIds[ 0 ];
		if ( next ) {
			setActiveViewId( next );
			setRecentIds( ( current ) => updateRecentIds( current, next ) );
		}
	}

	function selectView( id: string ) {
		actionVersion.current  += 1;
		activeViewIdRef.current = id;
		setActiveViewId( id );
		setRecentIds( ( current ) => updateRecentIds( current, id ) );
		setSaveNotice( "" );
		setSaveError( "" );
	}

	function _openRestored( view: DashboardViewConfig ) {
		setDraftViews( ( previous ) => ( { ...previous, [ view.id ]: view } ) );
		selectView( view.id );
	}

	const updateActiveView = useCallback(
		( update: ( view: DashboardViewConfig ) => DashboardViewConfig ) => {
			actionVersion.current += 1;
			const from             = ( persistedIds.has( activeViewId ) && savedView ) || null;
			touch( activeViewId, from, store.mode === "server" ? store.revision : "" );
			setDraftViews( ( previous ) => {
				const current = previous[ activeViewId ] || activeView;
				return current ? { ...previous, [ activeViewId ]: update( current ) } : previous;
			} );
			setSaveNotice( "" );
			setSaveError( "" );
		},
		[ activeView, activeViewId, persistedIds, savedView, store, touch, setSaveError, setSaveNotice ]
	);

	const updateTable = useCallback(
		( tableId: string, update: ( table: DashboardTableConfig ) => DashboardTableConfig ) => {
			updateActiveView( ( view ) => withUpdatedTable( view, tableId, update ) );
		},
		[ updateActiveView ]
	);

	const undoLog    = useViewHistory( {
		drafts: draftViews,
		saved: savedConfig.views,
		persisted: persistedIds,
		hydrated,
		offline,
		onEdit: copies.onEdit,
	} );
	// With autosave on every edit is saved already, so discarding goes back to how the view was opened.
	const discardTo  = autosaveOn ? undoLog.opened.get( activeViewId ) : savedView;
	const canDiscard = !!discardTo && ( autosaveOn ? !sameView( activeDraft, discardTo ) : dirty );

	function discardViewChanges() {
		if ( discardTo ) {
			updateActiveView( () => discardTo );
		}
	}

	function undoViewChange() {
		const items = undoLog.undo( activeDraft );
		if ( items ) {
			updateActiveView( ( view ) => ( { ...view, items } ) );
		}
	}

	function openNewView( name: string, items: DashboardViewItem[] ) {
		const id = newId( "view" );
		undoLog.made( id );
		touch( id, null );
		setDraftViews( ( previous ) => ( { ...previous, [ id ]: { id, name, items } } ) );
		selectView( id );
	}

	function addView() {
		const dataset = datasets[ 0 ];
		if ( !dataset ) {
			return;
		}
		openNewView( t( "numberedView", { number: viewIds.length + 1 } ), [
			tableItem( defaultTableForDataset( dataset, newId( "table" ), "full" ) ),
		] );
	}

	function duplicateView() {
		const name = activeView.name.trim() || t( "untitledView" );
		openNewView( t( "viewCopy", { name } ), withNewItemIds( activeView.items, newId ) );
	}

	const writes   = useViewWrites( writer, {
		datasets,
		hydrated,
		drafts: draftViews,
		saved: savedConfig.views,
		persisted: persistedIds,
		viewIds,
		recentIds,
		activeViewId,
		activeView,
		canDelete: canDeleteView,
		signedOut,
		fallbackCopyId,
		reconcile: reconcileView,
		copies,
		pins,
		messages,
		actionVersion,
		activeViewIdRef,
		draftsRef,
		setDraftViews,
		setActiveViewId,
		setRecentIds,
		setSignedOut,
		setOffline,
		selectView,
		adopt: adoptViews,
		stop: ( reason ) => {
			writer.stop();
			setStoppedBy( reason );
			setStore( ( current ) => ( { ...current, unreadable: true } ) );
		},
		retain,
	} );
	const autosave = useViewAutosave( {
		on: autosaveOn,
		hydrated,
		session,
		viewer: isViewer( session ),
		store,
		offline,
		signedOut,
		unsaved: hasUnsavedEdits,
		datasets,
		drafts: draftViews,
		saved: savedConfig.views,
		reconcile: reconcileView,
		activeViewId,
		conflicts: writes.conflicts,
		copies,
		writer,
		send: writes.sendView,
		adopt: adoptViews,
		catchUp,
		onRead: () => {
			setOffline( false );
			setSignedOut( false );
		},
	} );
	// Drafts live in this page only, so a reload loses these.
	const lost     = losesViewEdits( Object.values( draftViews ), savedConfig.views, reconcileView );

	return {
		activeView,
		activeViewId,
		recentIds,
		hydrated,
		dirty,
		hasUnsavedEdits,
		// With autosave on, a copy kept in this browser is safe: it saves when the page is next opened.
		editsAtRisk: autosaveOn ? autosave.atRisk : lost,
		// What signing out would leave unsent.
		unsentEdits: autosaveOn ? lost : hasUnsavedEdits,
		isSavedView: !!savedView,
		canDiscard,
		canUndo: undoLog.undoable.has( activeViewId ),
		undoViewChange,
		autosaveOn,
		setAutosave: storeAutosave,
		autosavePending: autosave.pending,
		autosaveMessage: autosave.message ? t( autosave.message ) : "",
		autosaveRefused: autosave.refused,
		canDeleteView,
		views,
		viewsForImpact,
		selectView,
		updateActiveView,
		updateTable,
		saveView: writes.saveView,
		discardViewChanges,
		deleteView: writes.deleteView,
		duplicateView,
		saving: writes.saving,
		pausedReason: writes.pausedReason,
		conflictPanel: {
			conflicts: writes.conflicts,
			onKeepMine: writes.keepMine,
			onUseNewer: writes.takeNewer,
		},
		viewsUnreadable: !!store.unreadable,
		viewsStoppedReason: store.unreadable ? t( stoppedBy ) : "",
		hiddenViewCount: store.hiddenViews.length,
		savedOnServer: store.mode === "server",
		offline,
		// Publishing moves the server revision, which would turn unsaved edits here into conflicts.
		offlinePanel: { ...offlinePanel, blocked: hasUnsavedEdits },
		copyOutcomes: copies.outcomes,
		leftCopies: copies.panel,
		signedOut,
		saveError: saveError ? t( saveError ) : "",
		saveNotice: saveNotice ? t( saveNotice ) : "",
		addView,
	};
}
