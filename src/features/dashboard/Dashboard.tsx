"use client";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import { Button } from "@/components/ui/button/Button";
import SaveLookupRuleDialog from "./SaveLookupRuleDialog";
import DemoTour from "@/components/tour/DemoTour";
import { tourSteps } from "@/components/tour/tourPlan";
import { useDemoTour } from "@/components/tour/useDemoTour";
import { startingDashboardConfig } from "@/lib/demo/spendingWorkspace";
import { isDemoVisitor } from "@/lib/session/session";
import { pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { canDraftOffline } from "./persistence/offlineViewDrafts";
import OfflineViewDrafts from "./OfflineViewDrafts";
import ViewConflicts from "./ViewConflicts";
import LeftViewEdits from "./LeftViewEdits";
import RefusedReviewEdits from "./review/components/RefusedReviewEdits";
import AccountControl from "@/components/account/AccountControl";
import { useSession } from "@/components/account/useSession";
import type { useSignOut } from "@/components/account/useSignOut";
import { useWorkspaceScope } from "@/components/account/useWorkspaceScope";
import { useHasUnsavedEditors } from "@/components/ui/unsaved/unsavedEditors";
import { useTranslations } from "next-intl";
import {
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import type {
	DatasetAdapter,
	DatasetField,
	ImportedDatasetSnapshot,
	SnapshotReplaceResult,
	SourceConnections,
} from "@/lib/datasets/contracts";
import { checkSnapshotReplacement } from "./controllers/checkSnapshotReplacement";
import {
	defaultTableField,
	defaultTableForDataset,
	tableItem,
	type DashboardTableConfig,
} from "@/lib/dashboard/contracts";
import ChartEditor from "@/components/charts/ChartEditor";
import AddMenu from "./AddMenu";
import SummaryCards from "./cards/SummaryCards";
import CardEditor from "./cards/CardEditor";
import type { SummaryCard } from "@/lib/cards/summaryCards";
import { useViewCards } from "./cards/useViewCards";
import DashboardChart from "./charts/DashboardChart";
import { useViewCharts } from "./charts/useViewCharts";
import {
	canAddItem,
	canRemoveItem,
	withAddedItem,
	withDuplicatedTable,
	withMovedItem,
	withReorderedItem,
	withoutItem,
} from "./model/viewItems";
import { replacementImpactsFor, type ReplacementImpactLabelKey } from "./model/replacementImpact";
import { SharedLookupLibrary } from "@/components/review/SharedLookupLibrary";
import SortableTableGrid from "@/components/review/SortableTableGrid";
import { useViewDrafts } from "./controllers/useViewDrafts";
import { usePinnedViews, useShownPins } from "./controllers/usePinnedViews";
import { useLeaveWarning } from "./controllers/useLeaveWarning";
import { AddTableDialog, WorkspaceSettingsDialog } from "./WorkspaceDialogs";
import { ViewSaveControls } from "./ViewSaveControls";
import ConnectionDialog, { type SourceFieldList } from "./ConnectionDialog";
import { discoveredPath } from "@/lib/datasets/fieldDiscovery";
import DashboardTable from "./DashboardTable";
import TableSettings from "./TableSettings";
import { newId } from "@/lib/newId";
import WorkspaceNavigation, { type WorkspaceScreen } from "./WorkspaceNavigation";
import { MAX_LOOKUP_VALUES, MAX_USER_LOOKUPS, useDashboardReview } from "./useDashboardReview";
import styles from "./dashboard.module.css";

type DashboardProps = {
	adapters: DatasetAdapter[];
	pendingEditsRef?: { current: boolean };
	signOut?: ReturnType<typeof useSignOut>;
	connections: SourceConnections;
	// False until the discovered fields are loaded, so saved views and review data are not checked against a partial set.
	fieldsReady?: boolean;
	// Dataset IDs whose discovered fields hit the limit.
	fieldLimitReached?: ReadonlySet<string>;
	// How long this device keeps the live records it fetched; omitted where nothing is saved.
	savedRecordHours?: number;
	onSavedRecordHours?: ( hours: number ) => void;
	imports?: {
		ready: boolean;
		loadFailed: boolean;
		snapshots: ImportedDatasetSnapshot[];
		add: ( snapshot: ImportedDatasetSnapshot, uploadApproved: boolean ) => Promise<void>;
		replace: (
			expected: ImportedDatasetSnapshot,
			snapshot: ImportedDatasetSnapshot
		) => Promise<"replaced" | "replacedWorkspace" | "replacedWorkspaceCacheFailed">;
	};
	/** The Message formats screen. Without it, the sidebar does not offer one. */
	renderFormats?: ( props: {
		mayEdit: boolean;
		/** The ids of the fields shown in each live table of the open view. */
		liveTables: readonly ReadonlySet<string>[];
		/** Shows discovered fields in those tables. The view then has a change to save. */
		onShowFields: ( fields: DatasetField[] ) => void;
		onOpenView: () => void;
	} ) => ReactNode;
	onOpenFormats?: () => void;
	renderImport?: ( props: {
		onImport: (
			snapshot: ImportedDatasetSnapshot,
			visibleFieldIds: string[],
			uploadApproved: boolean
		) => Promise<void>;
		replacementSnapshot: ImportedDatasetSnapshot | null;
		replacementReferences: Record<string, string[]>;
		replacementItems: string[];
		annotatedRecordIds: string[];
		replacementReady: boolean;
		onReplacementModeChange: ( active: boolean ) => void;
		onReplace: (
			expected: ImportedDatasetSnapshot,
			snapshot: ImportedDatasetSnapshot,
			previewUnmatchedCount: number
		) => Promise<SnapshotReplaceResult>;
	} ) => ReactNode;
};

function _sourceFieldLists(
	adapters: DatasetAdapter[],
	limitReached?: ReadonlySet<string>
): SourceFieldList[] {
	const lists = new Map<string, SourceFieldList>();
	for ( const adapter of adapters.filter( ( item ) => item.discoversFields ) ) {
		const fields   = adapter.dataset.fields.filter( ( field ) => discoveredPath( field.id ) );
		const previous = lists.get( adapter.sourceId );
		lists.set( adapter.sourceId, {
			sourceId: adapter.sourceId,
			fields: [ ...( previous?.fields ?? [] ), ...fields ],
			limitReached: ( previous?.limitReached ?? false ) || !!limitReached?.has( adapter.dataset.id ),
		} );
	}
	return [ ...lists.values() ];
}

// Without a cleanup, sign-out keeps the workspace hidden rather than claim it was removed.
// Refusals the import store names; anything else is a failed write.
const NAMED_REPLACE_FAILURES = new Set<string>( [
	"snapshotChanged",
	"workspaceReplaceRefused",
	"workspaceUnavailable",
] );

function _replaceFailure( error: unknown ): SnapshotReplaceResult {
	if ( error instanceof Error && NAMED_REPLACE_FAILURES.has( error.message ) ) {
		return error.message as SnapshotReplaceResult;
	}
	return "storageWriteFailed";
}

export default function Dashboard( {
	adapters,
	pendingEditsRef,
	signOut,
	connections,
	imports,
	renderImport,
	renderFormats,
	onOpenFormats,
	fieldsReady = true,
	fieldLimitReached,
	savedRecordHours,
	onSavedRecordHours,
}: DashboardProps ) {
	const cardText                                    = useTranslations( "cards" );
	const cardFallback                                = useRef<HTMLElement | null>( null );
	const addButton                                   = useRef<HTMLButtonElement>( null );
	const sourceCopy                                  = useTranslations( "sources.connection" );
	const t                                           = useTranslations( "dashboard.workspace" );
	const importT                                     = useTranslations( "dashboard.imports" );
	const datasets                                    = useMemo( () => adapters.map( ( adapter ) => adapter.dataset ), [ adapters ] );
	const datasetOptions                              = datasets.map( ( dataset ) => ( { value: dataset.id, label: dataset.label } ) );
	const restoreReady                                = ( imports?.ready ?? true ) && fieldsReady;
	const [ session, refreshSession ]                 = useSession();
	const viewerReadOnly                              = session.status === "signedIn" && session.role === "viewer";
	const demoVisitor                                 = isDemoVisitor( session );
	const allowLookupRules                            =
		session.status === "off" ||
		( session.status === "signedIn" && !viewerReadOnly ) ||
		( session.status === "unavailable" && ( pageWorkspaceScope().kind === "device" || canDraftOffline() ) ) ||
		demoVisitor;
	const review                                      = useDashboardReview( datasets, restoreReady, allowLookupRules, demoVisitor );
	const saveStateId                                 = useId();
	const reviewStorageLabel                          = review.storage === "server" ? "reviewStorageServer" : "reviewStorage";
	const initialConfig                               = useMemo( () => startingDashboardConfig( datasets ), [ datasets ] );
	const definitions                                 = useMemo( () => new Map( datasets.map( ( dataset ) => [ dataset.id, dataset ] ) ), [ datasets ] );
	const sourceFields                                = useMemo(
		() => _sourceFieldLists( adapters, fieldLimitReached ),
		[ adapters, fieldLimitReached ]
	);
	const [ screen, setScreen ]                       = useState<WorkspaceScreen>( "view" );
	const [ formatsOpened, setFormatsOpened ]         = useState( false );
	const showView                                    = useCallback( () => setScreen( "view" ), [] );
	const showingLookups                              = screen === "lookups";
	const [ replacementLock, setReplacementLock ]     = useState( false );
	const [ utility, setUtility ]                     = useState<{
		kind: "workspace" | "connection" | "add-table";
		sourceId?: string;
		opener: HTMLButtonElement;
	} | null>( null );
	const [ newTableDatasetId, setNewTableDatasetId ] = useState( datasets[ 0 ]?.id || "" );
	const pins                                        = usePinnedViews( () => initialConfig.views.slice( 0, 2 ).map( ( view ) => view.id ) );

	const {
		activeView,
		activeViewId,
		recentIds,
		hydrated,
		dirty,
		editsAtRisk,
		isSavedView,
		canDeleteView,
		views,
		viewsForImpact,
		selectView: selectDraft,
		updateActiveView,
		updateTable,
		saveView,
		discardViewChanges,
		canDiscard,
		canUndo,
		undoViewChange,
		unsentEdits,
		autosaveOn,
		setAutosave,
		autosavePending,
		autosaveMessage,
		autosaveRefused,
		deleteView,
		duplicateView,
		saveError,
		saveNotice,
		viewsUnreadable,
		hiddenViewCount,
		savedOnServer,
		offlinePanel,
		conflictPanel,
		pausedReason,
		saving,
		viewsStoppedReason,
		copyOutcomes,
		leftCopies,
		offline,
		signedOut,
		addView: addDraft,
	} = useViewDrafts( datasets, definitions, initialConfig, review, session, restoreReady, pins );
	const [ pinnedIds, setPinnedIds ] = useShownPins(
		pins,
		views.map( ( view ) => view.id )
	);
	// An unsaved view this browser could not keep is in this page only.
	const copyFailed                  = [ ...copyOutcomes.values() ].includes( "failed" );
	useWorkspaceScope( session );
	const tour                        = useDemoTour( demoVisitor && hydrated && !!renderFormats );
	// Keep draft state current; Page reads pending review edits directly when sign-out is requested.
	useLayoutEffect( () => {
		if ( pendingEditsRef ) {
			pendingEditsRef.current = !viewerReadOnly && hydrated && unsentEdits;
		}
	}, [ unsentEdits, hydrated, pendingEditsRef, viewerReadOnly ] );
	// Everything a reload would lose: view edits not saved, and editors with a draft of their own.
	const editorsChanged              = useHasUnsavedEditors();
	useLeaveWarning( hydrated && ( ( !viewerReadOnly && editsAtRisk ) || editorsChanged ) );
	// A refusal means the session ended or changed, so the account shown may be stale.
	useEffect( () => {
		if ( signedOut || review.refused || autosaveRefused ) {
			refreshSession();
		}
	}, [ signedOut, review.refused, autosaveRefused, refreshSession ] );
	const cards                       = useViewCards( activeView, datasets, review.fields, updateActiveView );
	const charts                      = useViewCharts(
		activeView,
		datasets,
		connections.bindings,
		review,
		updateActiveView,
		cards.preview,
		screen === "view" && !signedOut
	);
	const editingRow                  = cards.rows.find( ( row ) => row.id === cards.editor?.rowId );
	const editingIndex                = editingRow?.cards.findIndex( ( card ) => card.id === cards.editor?.cardId ) ?? -1;
	const cardData                    = {
		chartDatasets: charts.chartDatasets,
		reviewFields: review.fields,
		source: charts.cardSource,
	};
	function removeCard() {
		if (
			!editingRow ||
			editingIndex < 0 ||
			!window.confirm( cardText( "removeCardConfirm", { name: editingRow.cards[ editingIndex ].name } ) )
		) {
			return;
		}
		const neighbor       = editingRow.cards[ editingIndex + 1 ] ?? editingRow.cards[ editingIndex - 1 ];
		const row            = document.querySelector( `[data-cards-id="${ CSS.escape( editingRow.id ) }"]` );
		cardFallback.current = neighbor
			? ( row?.querySelector<HTMLElement>( `[data-card-id="${ CSS.escape( neighbor.id ) }"]` ) ?? null )
			: null;
		cards.remove( editingRow.id, editingRow.cards[ editingIndex ].id );
		cards.close();
	}
	const editingChartId              = charts.editing?.id;
	const replacementSnapshot         =
		imports?.snapshots.find( ( snapshot ) => snapshot.dataset.id === newTableDatasetId ) ?? null;
	const replacementImpacts          = useMemo(
		() =>
			replacementSnapshot
				? replacementImpactsFor(
						viewsForImpact,
						review.fields,
						replacementSnapshot.dataset.id,
						( key: ReplacementImpactLabelKey, field ) => importT( key, { field: field ?? "" } )
					)
				: { references: {}, items: [] },
		[ viewsForImpact, review.fields, replacementSnapshot, importT ]
	);
	const replacementReferences       = replacementImpacts.references;
	const replacementItems            = replacementImpacts.items;
	const annotatedRecordIds          = replacementSnapshot
		? [ ...review.recordIdsWithReviewData( replacementSnapshot.dataset.id ) ]
		: [];
	const viewReadOnlyReason          = _viewReadOnlyReason();
	// With autosave on there is no Save view button. A page that cannot save keeps the disabled one and why.
	const automatic                   = autosaveOn && !viewReadOnlyReason;
	// Why the view on screen is not getting saved by itself.
	const saveProblem                 = pausedReason || autosaveMessage;
	// Views this page cannot read may use fields the replacement drops.
	const replacementReady            =
		!!replacementSnapshot && !!imports?.ready && hydrated && review.available && !viewsUnreadable;

	function _viewReadOnlyReason() {
		return viewerReadOnly ? t( "viewerReadOnly" ) : viewsStoppedReason;
	}

	// What saving is doing, or last said, about the view on screen. Empty when there is nothing to say.
	function viewSaveStatus() {
		if ( automatic ) {
			return saveProblem || ( autosavePending || saving ? t( "savingView" ) : saveNotice );
		}
		if ( saving ) {
			return t( "savingView" );
		}
		return pausedReason || saveNotice;
	}

	function saveStateText() {
		const unsaved = dirty && !automatic;
		return viewReadOnlyReason || viewSaveStatus() || t( unsaved ? "unsavedView" : reviewStorageLabel );
	}

	function selectView( id: string ) {
		selectDraft( id );
		setScreen( "view" );
	}

	function addView() {
		addDraft();
		setScreen( "view" );
	}

	function openFormats() {
		setFormatsOpened( true );
		setScreen( "formats" );
		onOpenFormats?.();
	}

	const liveDatasets = new Set(
		adapters.filter( ( adapter ) => adapter.discoversFields ).map( ( adapter ) => adapter.dataset.id )
	);
	const liveTables   = ( activeView?.items ?? [] ).flatMap( ( item ) =>
		item.kind === "table" && liveDatasets.has( item.datasetId ) ? [ item ] : []
	);

	function showInLiveTables( fields: DatasetField[] ) {
		for ( const { id } of liveTables ) {
			updateTable( id, ( table ) => {
				const shown = new Set( table.fields.map( ( field ) => field.fieldId ) );
				const added = fields.filter( ( field ) => !shown.has( field.id ) );
				return { ...table, fields: [ ...table.fields, ...added.map( defaultTableField ) ] };
			} );
		}
	}

	async function deleteActiveView() {
		const deleted = await deleteView();
		if ( deleted ) {
			setScreen( "view" );
		}
		return deleted;
	}

	function addTable() {
		const dataset = definitions.get( newTableDatasetId );
		if ( !dataset || !activeView ) {
			return;
		}
		updateActiveView( ( view ) =>
			withAddedItem( view, tableItem( defaultTableForDataset( dataset, newId( "table" ), "half" ) ) )
		);
		setUtility( null );
	}

	async function addImportedTable(
		snapshot: ImportedDatasetSnapshot,
		visibleFieldIds: string[],
		uploadApproved: boolean
	) {
		if ( !imports?.ready || !activeView ) {
			throw new Error( "The import catalogue is unavailable." );
		}
		await imports.add( snapshot, uploadApproved );
		const visible = new Set( visibleFieldIds );
		const table   = defaultTableForDataset( snapshot.dataset, newId( "table" ), "half" );
		table.fields  = snapshot.dataset.fields
			.filter( ( field ) => visible.has( field.id ) && !field.detailOnly )
			.map( defaultTableField );
		updateActiveView( ( view ) => withAddedItem( view, tableItem( table ) ) );
		setUtility( null );
	}

	async function replaceSnapshot(
		expected: ImportedDatasetSnapshot,
		snapshot: ImportedDatasetSnapshot,
		previewUnmatchedCount: number
	): Promise<SnapshotReplaceResult> {
		if ( !imports || !replacementReady ) {
			return "replacementReadFailed";
		}
		const issue = checkSnapshotReplacement( {
			expected,
			snapshot,
			previewUnmatchedCount,
			datasets,
			viewsForImpact,
			fields: review.fields,
			annotatedRecordIds,
		} );
		if ( issue ) {
			return issue;
		}
		try {
			const result = await imports.replace( expected, snapshot );
			setReplacementLock( false );
			return result;
		} catch ( error ) {
			return _replaceFailure( error );
		}
	}

	function duplicateTable( table: DashboardTableConfig ) {
		updateActiveView( ( view ) =>
			withDuplicatedTable( view, table.id, newId( "table" ), t( "tableCopy", { title: table.title } ) )
		);
	}

	// Tables and charts leave a view the same way. The last item has no remove.
	function removeItem( itemId: string ) {
		const item = activeView.items.find( ( entry ) => entry.id === itemId );
		if (
			!item ||
			!canRemoveItem( activeView ) ||
			!window.confirm(
				item.kind === "cards"
					? cardText( "removeRowConfirm", { title: item.title } )
					: t( "removeTable", { title: item.title } )
			)
		) {
			return false;
		}
		updateActiveView( ( view ) => withoutItem( view, itemId ) );
		window.requestAnimationFrame( () => addButton.current?.focus( { preventScroll: true } ) );
		return true;
	}

	// The fifth card takes the add buttons away, so focus needs a card to land on.
	function saveCard( card: SummaryCard ) {
		const row            = document.querySelector( `[data-cards-id="${ CSS.escape( editingRow?.id ?? "" ) }"]` );
		cardFallback.current =
			[ ...( row?.querySelectorAll<HTMLElement>( "[data-card-id]" ) ?? [] ) ].at( -1 ) ?? null;
		cards.save( card );
	}

	function moveTable( tableId: string, direction: -1 | 1 ) {
		updateActiveView( ( view ) => withMovedItem( view, tableId, direction ) );
	}

	function reorderTable( sourceId: string, targetId: string ) {
		updateActiveView( ( view ) => withReorderedItem( view, sourceId, targetId ) );
	}

	return (
		<main className={ styles.dashboard }>
			<WorkspaceNavigation
				views            ={ views }
				activeViewId     ={ activeViewId }
				recentIds        ={ recentIds }
				pinnedIds        ={ pinnedIds }
				onPinnedIdsChange={ setPinnedIds }
				screen           ={ screen }
				showAccounts     ={ session.status === "signedIn" && session.role === "owner" }
				onSelectView     ={ selectView }
				onShowLookups    ={ () => setScreen( "lookups" ) }
				onShowFormats    ={ renderFormats && openFormats }
				onTakeTour       ={ demoVisitor ? tour.start : undefined }
				onShowSettings   ={ ( opener ) => setUtility( { kind: "workspace", opener } ) }
				viewAction       ={
					<AddMenu
						label     ={ t( "add" ) }
						disabled  ={ !canAddItem( activeView ) && !cards.canAddCard }
						triggerRef={ addButton }
						choices   ={ [
							{
								icon: "card",
								label: t( "addCardChoice" ),
								disabled: !hydrated || !cards.canAddCard,
								onSelect: cards.addCard,
							},
							{
								icon: "chart",
								label: t( "addChartChoice" ),
								disabled: !canAddItem( activeView ),
								onSelect: ( opener ) => charts.openEditor( null, opener ),
							},
							{
								icon: "table",
								label: t( "addTableChoice" ),
								disabled: !canAddItem( activeView ),
								onSelect: ( opener ) => setUtility( { kind: "add-table", opener } ),
							},
						] }
					/>
				}
				utilityActions   ={
					<div className={ styles.utilityActions }>
						{ signOut && <AccountControl session={ session } signOut={ signOut } /> }
					</div>
				}
				heading          ={
					<header className={ styles.headerRow }>
						<div>
							<p className={ styles.tableKicker }>{ t( "identity" ) }</p>
							<h1>{ t( "heading" ) }</h1>
							<p className={ styles.headerDescription }>{ t( "description" ) }</p>
						</div>
						<ViewSaveControls
							statusId    ={ saveStateId }
							status      ={ saveStateText() }
							problem     ={ saveProblem }
							dirty       ={ dirty }
							automatic   ={ automatic }
							canUndo     ={ canUndo }
							saveDisabled={ !hydrated || !!viewReadOnlyReason }
							saveBlocked ={ !!pausedReason }
							describeSave={ !!( viewReadOnlyReason || pausedReason ) }
							onUndo      ={ undoViewChange }
							onSave      ={ saveView }
						/>
					</header>
				}
				lookups          ={
					<>
						{ review.error && (
							<p className={ styles.tableError } role="alert">
								{ review.error }
							</p>
						) }
						<RefusedReviewEdits edits={ review.refusedEdits } />
						<SharedLookupLibrary
							lookups         ={ review.lookups }
							fields          ={ review.lookupUsageFields }
							onCreateLookup  ={ review.createLookup }
							onDeleteLookup  ={ review.deleteLookup }
							onEditLookup    ={ review.editLookup }
							countValueUse   ={ review.countLookupValueUse }
							onCreateFromJson={ review.createLookupFromJson }
							limits          ={ {
								userLookupCount: review.lookups.length,
								maxUserLookups: MAX_USER_LOOKUPS,
								maxLookupValues: MAX_LOOKUP_VALUES,
							} }
						/>
					</>
				}
				formats          ={
					formatsOpened &&
					renderFormats?.( {
						mayEdit: !viewerReadOnly,
						liveTables: liveTables.map(
							( table ) => new Set( table.fields.map( ( field ) => field.fieldId ) )
						),
						onShowFields: showInLiveTables,
						onOpenView: () => setScreen( "view" ),
					} )
				}
			>
				{ connections.sources
					.filter( ( source ) => source.status === "rejected" )
					.map( ( source ) => (
						<p key={ source.id } className={ styles.saveState } role="status">
							{ connections.sources.filter( ( item ) => item.status !== "not-required" ).length > 1
								? sourceCopy( "rejectedNamed", { source: source.label } )
								: sourceCopy( "rejected" ) }
						</p>
					) ) }
				{ review.lookupRuleNotice && (
					<p className={ styles.saveState } role="status">
						{ review.lookupRuleNotice }
					</p>
				) }
				{ !viewerReadOnly && <ViewConflicts { ...conflictPanel } /> }
				{ saveError && (
					<div className={ styles.tableError } role="alert">
						{ saveError }
					</div>
				) }
				{ review.error && (
					<p className={ styles.tableError } role="alert">
						{ review.error }
					</p>
				) }
				<RefusedReviewEdits edits={ review.refusedEdits } />
				{ imports?.loadFailed && (
					<p className={ styles.tableError } role="alert">
						{ t( "importStorageUnavailable" ) }
					</p>
				) }
				<OfflineViewDrafts { ...offlinePanel } />
				<LeftViewEdits { ...leftCopies } />
				{ copyFailed && (
					<p className={ styles.tableError } role="alert">
						{ t( automatic ? "copyNotKeptAuto" : "copyNotKept" ) }
					</p>
				) }
				{ offline && savedOnServer && (
					<p className={ styles.saveState } role="status">
						{ t( automatic ? "viewsOfflineAuto" : "viewsOffline" ) }
					</p>
				) }
				{ signedOut && (
					<p className={ styles.saveState } role="status">
						{ t( "viewsSignedOut" ) }
					</p>
				) }
				{ hiddenViewCount > 0 && (
					<p className={ styles.saveState } role="status">
						{ t( "hiddenViews", { count: hiddenViewCount } ) }
					</p>
				) }

				<section aria-label={ t( "viewTables", { view: activeView.name } ) }>
					<SortableTableGrid
						key      ={ activeView.id }
						layout   ={ { tables: activeView.items } }
						className={ styles.grid }
						onReorder={ reorderTable }
					>
						{ ( table, handle ) =>
							table.kind === "cards" ? (
								<SummaryCards
									{ ...cardData }
									item     ={ table }
									handle   ={ handle }
									itemCount={ activeView.items.length }
									onRemove ={ () => removeItem( table.id ) }
									onEdit   ={ ( cardId, opener ) => cards.openEditor( table.id, cardId, opener ) }
									onReorder={ ( from, to ) => cards.reorder( table.id, from, to ) }
									onReload ={ charts.reload }
									onConnect={ ( datasetId, opener ) =>
										setUtility( {
											kind: "connection",
											sourceId: connections.bindings.get( datasetId )?.sourceId,
											opener,
										} )
									}
								/>
							) : table.kind === "chart" ? (
								<DashboardChart
									chart    ={ table }
									datasets ={ charts.chartDatasets }
									source   ={ charts.source }
									handle   ={ handle }
									onEdit   ={ charts.openEditor }
									onReload ={ charts.reload }
									onConnect={ ( datasetId, event ) =>
										setUtility( {
											kind: "connection",
											sourceId: connections.bindings.get( datasetId )?.sourceId,
											opener: event.currentTarget,
										} )
									}
								/>
							) : (
								<DashboardTable
									onReaderPause   ={ charts.pauseTable }
									adapter         ={ connections.bindings.get( table.datasetId ) }
									dataset         ={ definitions.get( table.datasetId ) }
									table           ={ table }
									onConnect       ={ ( event ) =>
										setUtility( {
											kind: "connection",
											sourceId: connections.bindings.get( table.datasetId )?.sourceId,
											opener: event.currentTarget,
										} )
									}
									review          ={ review }
									isShowingLookups={ showingLookups }
									onManageLookups ={ () => setScreen( "lookups" ) }
									handle          ={ handle }
									onUpdate        ={ ( patch ) =>
										updateTable( table.id, ( current ) => ( { ...current, ...patch } ) )
									}
									settings        ={ ( options, reviewSettings ) => (
										<TableSettings
											table         ={ table }
											index         ={ activeView.items.findIndex( ( item ) => item.id === table.id ) }
											filterOptions ={ options }
											reviewSettings={ reviewSettings }
											definitions   ={ definitions }
											datasetOptions={ datasetOptions }
											tableCount    ={ activeView.items.length }
											canDuplicate  ={ canAddItem( activeView ) }
											updateTable   ={ updateTable }
											moveTable     ={ moveTable }
											duplicateTable={ duplicateTable }
											removeTable   ={ removeItem }
										/>
									) }
								/>
							)
						}
					</SortableTableGrid>
				</section>
			</WorkspaceNavigation>
			{ tour.running && (
				<DemoTour
					steps        ={ tourSteps(
						review.fields.some( ( field ) => field.type === "lookup" && field.settings?.enabled ),
						activeView.items.some( ( item ) => item.kind === "chart" )
					) }
					screen       ={ screen === "view" || screen === "formats" ? screen : "other" }
					greeted      ={ tour.running === "menu" }
					onShowFormats={ openFormats }
					onShowView   ={ showView }
					onEnd        ={ tour.end }
				/>
			) }
			<ModalPresence>
				{ cards.editor && cards.editing && editingRow && (
					<CardEditor
						key          ={ JSON.stringify( [ activeView.id, editingRow.id, cards.editor.cardId ] ) }
						{ ...cardData }
						mode         ={ cards.editor.cardId ? "edit" : "create" }
						initial      ={ cards.editing }
						opener       ={ cards.editor.opener }
						onPreview    ={ cards.onPreview }
						onSave       ={ saveCard }
						onClose      ={ cards.close }
						canRemove    ={
							editingIndex >= 0 && ( editingRow.cards.length > 1 || canRemoveItem( activeView ) )
						}
						onRemove     ={ removeCard }
						fallbackFocus={ editingRow.cards.length === 1 ? addButton : cardFallback }
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ charts.editor && (
					<ChartEditor
						key            ={ charts.editor.chartId ?? "new" }
						mode           ={ charts.editor.chartId ? "edit" : "create" }
						datasets       ={ charts.chartDatasets }
						recordsSource  ={ charts.source }
						initial        ={ charts.editing ?? undefined }
						canRemove      ={ canRemoveItem( activeView ) }
						opener         ={ charts.editor.opener }
						onSave         ={ charts.save }
						onRemove       ={
							editingChartId
								? () => {
										if ( removeItem( editingChartId ) ) {
											charts.close();
										}
									}
								: undefined
						}
						onClose        ={ charts.close }
						onDatasetChange={ charts.onDatasetChange }
						filterContext  ="production"
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ utility?.kind === "connection" && (
					<ConnectionDialog
						connections ={ connections }
						sourceFields={ sourceFields }
						sourceId    ={ utility.sourceId }
						opener      ={ utility.opener }
						onClose     ={ () => setUtility( null ) }
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ utility?.kind === "workspace" && (
					<WorkspaceSettingsDialog
						opener            ={ utility.opener }
						views             ={ views }
						activeViewId      ={ activeViewId }
						name              ={ activeView.name }
						ready             ={ hydrated }
						dirty             ={ dirty }
						isSavedView       ={ isSavedView }
						canDiscard        ={ canDiscard }
						canDeleteView     ={ canDeleteView }
						automatic         ={ automatic }
						autosaveOn        ={ autosaveOn }
						onAutosave        ={ setAutosave }
						saveProblem       ={ saveProblem }
						saveNotice        ={ viewSaveStatus() }
						saveBlocked       ={ !!pausedReason }
						saveError         ={ saveError }
						savedOnServer     ={ savedOnServer }
						readOnlyReason    ={ viewReadOnlyReason }
						onSelectView      ={ selectView }
						onNameChange      ={ ( name ) => updateActiveView( ( view ) => ( { ...view, name } ) ) }
						onNewView         ={ addView }
						onDuplicateView   ={ () => {
							duplicateView();
							setScreen( "view" );
						} }
						onSaveView        ={ saveView }
						onDiscardChanges  ={ discardViewChanges }
						onDeleteView      ={ deleteActiveView }
						connections       ={ connections }
						savedRecordHours  ={ savedRecordHours }
						onSavedRecordHours={ onSavedRecordHours }
						onClose           ={ () => setUtility( null ) }
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ utility?.kind === "add-table" && (
					<AddTableDialog
						opener              ={ utility.opener }
						datasetId           ={ newTableDatasetId }
						options             ={ datasetOptions }
						onDatasetChange     ={ setNewTableDatasetId }
						onAddTable          ={ addTable }
						lockDatasetSelection={ replacementLock }
						lockAddTable        ={ replacementLock }
						importContent       ={
							imports && renderImport
								? renderImport( {
										onImport: addImportedTable,
										replacementSnapshot,
										replacementReferences,
										replacementItems,
										annotatedRecordIds,
										replacementReady,
										onReplace: replaceSnapshot,
										onReplacementModeChange: setReplacementLock,
									} )
								: undefined
						}
						onClose             ={ () => {
							setReplacementLock( false );
							setUtility( null );
						} }
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ review.ruleDraft && (
					<SaveLookupRuleDialog
						draft  ={ review.ruleDraft }
						review ={ review }
						onClose={ review.closeLookupRule }
					/>
				) }
			</ModalPresence>
		</main>
	);
}
