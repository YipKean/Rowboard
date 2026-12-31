"use client";

import { useOfflineViews } from "./useOfflineViews";
import type { PinnedViews } from "./usePinnedViews";
import { useWorkingCopies } from "./useWorkingCopies";
import type { SessionState } from "@/lib/session/session";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { updateRecentIds } from "@/components/view-picker/viewSelection";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import {
	defaultTableForDataset,
	parseDashboardConfig,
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
import { chartItems, tableItems, withNewItemIds, withUpdatedTable } from "../model/viewItems";
import {
	canReadServerViews,
	loadViewConfig,
	resumeServerStore,
	saveViewConfig,
	splitByDatasets,
	ViewConflictError,
	ViewForbiddenError,
	ViewNetworkError,
	ViewSignedOutError,
	ViewUpdateRequiredError,
	type ViewStore,
} from "../persistence/viewConfigStorage";

type SaveError =
	| "viewNameRequired"
	| "invalidView"
	| "viewSaveFailed"
	| "viewSaveConflict"
	| "viewDeleteFailed"
	| "viewSaveSignedOut"
	| "viewSaveForbidden"
	| "viewUpdateRequired";

function _saveFailure( error: unknown, fallback: SaveError ): SaveError {
	if ( error instanceof ViewConflictError ) {
		return "viewSaveConflict";
	}
	if ( error instanceof ViewSignedOutError ) {
		return "viewSaveSignedOut";
	}
	if ( error instanceof ViewUpdateRequiredError ) {
		return "viewUpdateRequired";
	}
	return error instanceof ViewForbiddenError ? "viewSaveForbidden" : fallback;
}

// A refused session keeps the page signed out; any other refusal means the server took the session; a
// request that never got an answer says nothing new.
function _stillSignedOut( error: unknown, current: boolean ) {
	if ( error instanceof ViewSignedOutError ) {
		return true;
	}
	if (
		error instanceof ViewConflictError ||
		error instanceof ViewForbiddenError ||
		error instanceof ViewUpdateRequiredError
	) {
		return false;
	}
	return current;
}

function _ids( config: DashboardConfig | null ): ReadonlySet<string> {
	return new Set( config?.views.map( ( view ) => view.id ) );
}

/**
 * The drafts once `viewId` was saved as `saved`. Edits made while it was saving stay, under the saved id.
 * `replaced` are unedited stand-ins that a saved view makes unnecessary.
 */
function _afterSave(
	drafts: Record<string, DashboardViewConfig>,
	viewId: string,
	draftAtSave: DashboardViewConfig | undefined,
	saved: DashboardViewConfig,
	replaced: DashboardViewConfig[]
) {
	const current = drafts[ viewId ];
	if ( current !== draftAtSave && !current ) {
		return drafts;
	}
	const next    = { ...drafts, [ saved.id ]: current === draftAtSave ? saved : { ...current, id: saved.id } };
	if ( saved.id !== viewId ) {
		delete next[ viewId ];
	}
	for ( const view of replaced ) {
		if ( next[ view.id ] === view ) {
			delete next[ view.id ];
		}
	}
	return next;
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
	const [ saveError, setSaveError ]           = useState<SaveError | "">( "" );
	const [ saveNotice, setSaveNotice ]         = useState<
		"offlineDraftSaved" | "viewSaved" | "viewSavedServer" | "viewDeleted" | "viewCacheWarning" | ""
	>( "" );
	// Saved views that exist on the server. A display-only fallback is never one, whatever its id.
	const [ persistedIds, setPersistedIds ]     = useState<ReadonlySet<string>>( () => new Set() );
	const [ fallbackCopyId, setFallbackCopyId ] = useState<string | null>( null );
	const unsavedEditsRef                       = useRef( false );
	const {
		retain,
		snapshot,
		panel: offlinePanel,
	} = useOfflineViews( session, hydrated, store.revision, unsavedEditsRef );
	const applied                               = useRef( snapshot );
	const actionVersion                         = useRef( 0 );
	const activeViewIdRef                       = useRef( activeViewId );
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
	} );
	const { touch }                             = copies;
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
	}, [ datasets, initialConfig, restoreReady, restorePins ] );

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
	}, [ signedOut ] );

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
	}, [ hasUnsavedEdits ] );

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
		setStore( { mode: "server", revision: snapshot.revision, hiddenViews } );
		setSavedConfig( config );
		setPersistedIds( _ids( config ) );
		setSaveNotice( ( current ) => ( current === "offlineDraftSaved" ? "" : current ) );
		setDraftViews( Object.fromEntries( config.views.map( ( view ) => [ view.id, view ] ) ) );
		if ( !config.views.some( ( view ) => view.id === activeViewIdRef.current ) ) {
			activeViewIdRef.current = config.activeViewId;
			setActiveViewId( config.activeViewId );
		}
	}, [ snapshot, hasUnsavedEdits, datasets, store.revision ] );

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
			view && tableItems( view ).map( ( table ) => definitions.get( table.datasetId )?.label )
		);
		return {
			id,
			name: view?.name.trim() || t( "untitledView" ),
			description: [ ...sourceLabels ].filter( Boolean ).join( " · " ),
			tableCount: view ? tableItems( view ).length : 0,
			chartCount: view ? chartItems( view ).length : 0,
		};
	} );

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
			touch( activeViewId );
			setDraftViews( ( previous ) => {
				const current = previous[ activeViewId ] || activeView;
				return current ? { ...previous, [ activeViewId ]: update( current ) } : previous;
			} );
			setSaveNotice( "" );
			setSaveError( "" );
		},
		[ activeView, activeViewId, touch ]
	);

	const updateTable = useCallback(
		( tableId: string, update: ( table: DashboardTableConfig ) => DashboardTableConfig ) => {
			updateActiveView( ( view ) => withUpdatedTable( view, tableId, update ) );
		},
		[ updateActiveView ]
	);

	async function saveView() {
		if ( !hydrated ) {
			return;
		}
		setSaveNotice( "" );
		const viewId      = activeViewId;
		const version     = actionVersion.current;
		const draftAtSave = draftViews[ viewId ];
		const name        = activeView.name.trim();
		if ( !name ) {
			setSaveError( "viewNameRequired" );
			return;
		}
		// While every saved view is hidden, the stand-in shown can share a hidden view's id. It is saved
		// under an id of its own, so the hidden view stays as it is.
		const hiddenIds   = new Set( store.hiddenViews.map( ( view ) => view.id ) );
		const standIns    = savedConfig.views.filter( ( view ) => hiddenIds.has( view.id ) );
		const savedViews  = savedConfig.views.filter( ( view ) => !hiddenIds.has( view.id ) );
		const savedId     = ( hiddenIds.has( viewId ) && fallbackCopyId ) || viewId;
		const namedView   = { ...activeView, id: savedId, name };
		const views       = savedViews.some( ( view ) => view.id === savedId )
			? savedViews.map( ( view ) => ( view.id === savedId ? namedView : view ) )
			: [ ...savedViews, namedView ];
		const next        = parseDashboardConfig(
			{ ...savedConfig, activeViewId: savedId, views: views.map( reconcileView ) },
			datasets
		);
		if ( !next ) {
			setSaveError( "invalidView" );
			return;
		}
		// Signed out, the save still goes to the server: a sign-in made in another tab lets it through.
		const target      = signedOut ? resumeServerStore( store ) : store;
		try {
			if ( target.mode === "server" && !navigator.onLine ) {
				throw new ViewNetworkError();
			}
			const savedStore = await saveViewConfig( next, target );
			// The draft becomes the saved form, so a view that was just saved never compares as unsaved.
			const savedDraft = next.views.find( ( view ) => view.id === savedId ) ?? namedView;
			setStore( savedStore );
			setSavedConfig( next );
			setPersistedIds( _ids( next ) );
			setDraftViews( ( previous ) => _afterSave( previous, viewId, draftAtSave, savedDraft, standIns ) );
			copies.saved( viewId, savedDraft, savedStore.mode === "server" ? savedStore.revision : "" );
			if ( savedId !== viewId ) {
				pins.alsoPin( viewId, savedId );
				setActiveViewId( ( current ) => ( current === viewId ? savedId : current ) );
				setRecentIds( ( current ) => current.map( ( id ) => ( id === viewId ? savedId : id ) ) );
			}
			setOffline( false );
			setSignedOut( false );
			if ( actionVersion.current === version ) {
				let notice: "viewCacheWarning" | "viewSavedServer" | "viewSaved";
				if ( savedStore.cacheWarning ) {
					notice = "viewCacheWarning";
				} else if ( target.mode === "server" ) {
					notice = "viewSavedServer";
				} else {
					notice = "viewSaved";
				}
				setSaveNotice( notice );
				setSaveError( "" );
			}
		} catch ( error ) {
			const draftable =
				error instanceof ViewNetworkError &&
				!!savedView &&
				persistedIds.has( viewId ) &&
				!signedOut &&
				target.mode === "server";
			if ( draftable ) {
				if ( await retain( namedView, savedView, target.revision ) ) {
					// Keep the server version in the workspace. The offline edit lives only in its review panel.
					setDraftViews( ( previous ) =>
						previous[ viewId ] === draftAtSave ? { ...previous, [ viewId ]: savedView } : previous
					);
					if ( actionVersion.current === version ) {
						setSaveNotice( "offlineDraftSaved" );
						setSaveError( "" );
					}
					return;
				}
			}
			setSignedOut( ( current ) => _stillSignedOut( error, current ) );
			if ( actionVersion.current === version ) {
				setSaveError( _saveFailure( error, "viewSaveFailed" ) );
			}
		}
	}

	function discardViewChanges() {
		if ( savedView ) {
			updateActiveView( () => savedView );
		}
	}

	async function deleteView() {
		if ( !hydrated || !canDeleteView ) {
			return false;
		}
		const remainingIds  = viewIds.filter( ( id ) => id !== activeViewId );
		const nextViewId    = recentIds.find( ( id ) => remainingIds.includes( id ) ) ?? remainingIds[ 0 ];
		const deletedViewId = activeViewId;
		const version       = actionVersion.current;
		let cacheWarning    = false;
		if ( savedView ) {
			try {
				const views       = savedConfig.views.filter( ( view ) => view.id !== activeViewId );
				const nextSavedId = views.some( ( view ) => view.id === nextViewId )
					? nextViewId
					: ( views.find( ( view ) => view.id === savedConfig.activeViewId )?.id ?? views[ 0 ]?.id );
				if ( !nextSavedId ) {
					return false;
				}
				const next        = { ...savedConfig, activeViewId: nextSavedId, views };
				const savedStore  = await saveViewConfig( next, signedOut ? resumeServerStore( store ) : store );
				setStore( savedStore );
				setSavedConfig( next );
				setPersistedIds( _ids( next ) );
				setSignedOut( false );
				cacheWarning      = !!savedStore.cacheWarning;
			} catch ( error ) {
				setSignedOut( ( current ) => _stillSignedOut( error, current ) );
				if ( actionVersion.current === version ) {
					setSaveError( _saveFailure( error, "viewDeleteFailed" ) );
					setSaveNotice( "" );
				}
				return false;
			}
		}
		setDraftViews( ( previous ) => {
			const next = { ...previous };
			delete next[ deletedViewId ];
			return next;
		} );
		copies.drop( deletedViewId );
		pins.unpin( deletedViewId );
		const sameContext   = actionVersion.current === version && activeViewIdRef.current === deletedViewId;
		if ( sameContext ) {
			selectView( nextViewId );
		}
		setRecentIds( ( current ) => current.filter( ( id ) => id !== deletedViewId ) );
		if ( sameContext ) {
			setSaveNotice( cacheWarning ? "viewCacheWarning" : "viewDeleted" );
		}
		return true;
	}

	function openNewView( name: string, items: DashboardViewItem[] ) {
		const id = newId( "view" );
		touch( id );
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

	return {
		activeView,
		activeViewId,
		recentIds,
		hydrated,
		dirty,
		hasUnsavedEdits,
		// Drafts live in this page only, so a reload loses these.
		editsAtRisk: losesViewEdits( Object.values( draftViews ), savedConfig.views, reconcileView ),
		isSavedView: !!savedView,
		canDeleteView,
		views,
		viewsForImpact,
		selectView,
		updateActiveView,
		updateTable,
		saveView,
		discardViewChanges,
		deleteView,
		duplicateView,
		viewsUnreadable: !!store.unreadable,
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
