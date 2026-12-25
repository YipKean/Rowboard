"use client";

import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { arrayMove } from "@dnd-kit/sortable";
import SortableTableGrid from "@/components/review/SortableTableGrid";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import ChartEditor from "@/components/charts/ChartEditor";
import type { ChartRecordsSource, ChartSettings } from "@/lib/charts/chartTypes";
import {
	allTransactions,
	allLookups,
	countUserLookups,
	createDefaultState,
	createLookupOptionRegistry,
	MAX_LOOKUP_NAME_LENGTH,
	MAX_LOOKUP_VALUE_LENGTH,
	MAX_LOOKUP_VALUES,
	MAX_USER_LOOKUPS,
	restoreState,
	STORAGE_KEY,
	TRANSACTION_CATEGORIES_LOOKUP_ID,
} from "./model";
import type { PrototypeState } from "./model";
import { tableItems, type ChartItem, type ViewItem, type ViewKey, type PrototypeTable } from "./tableLayouts";
import {
	canAddItem,
	canRemoveItem,
	withNewChart,
	withNewTable,
	withUpdatedChart,
	withoutItem,
} from "./viewItems";
import { datasetRecords } from "./chartDatasets";
import { prototypeChartDatasets } from "./chartSchemas";
import ChartPanel from "./ChartPanel";
import TransactionTable from "./TransactionTable";
import { categoryFor, amountLabel } from "./reviewValues";
import { Modal } from "@/components/ui/dialog/Modal";
import LookupLibrary from "./LookupLibrary";
import ViewPicker, { type ViewPickerItem } from "@/components/view-picker/ViewPicker";
import styles from "./prototype.module.css";

type WorkspaceSection          = ViewKey | "lookups";
type TransactionViewDefinition = Omit<ViewPickerItem, "count"> & { id: ViewKey };
const initialPinnedViewIds     = [ "daily", "monthly" ];

function WorkspaceIcon( {
	name,
}: {
	name: "daily" | "monthly" | "lookups" | "workspace" | "menu" | "collapse";
} ) {
	const paths = {
		daily: "M4 7h16v13H4zM7 3h10l3 4H4l3-4M8 12h8M8 16h5",
		monthly: "M4 5h16v15H4zM8 3v4M16 3v4M4 10h16M8 14v3M12 12v5M16 15v2",
		lookups: "M9 3H4v18h16V8h-5V3H9M8 11h4M8 15h8M8 18h6",
		workspace: "M6 3h9l4 4v14H6zM14 3v5h5M10 12h5M10 16h5",
		menu: "M4 6h16M4 12h16M4 18h16",
		collapse: "m14 6-6 6 6 6",
	};

	return (
		<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path
				d             ={ paths[ name ] }
				stroke        ="currentColor"
				strokeWidth   ="1.7"
				strokeLinecap ="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function WorkspaceIdentity() {
	const t = useTranslations( "prototypes.transactionReview" );
	return (
		<span className={ styles.workspaceIdentity }>
			<span className={ styles.workspaceMark }>
				<WorkspaceIcon name="workspace" />
			</span>
			<strong>{ t.rich( "identity", { break: () => <br /> } ) }</strong>
		</span>
	);
}

function WorkspaceDataset( { count }: { count: number } ) {
	const t = useTranslations( "prototypes.transactionReview" );
	return (
		<div className={ styles.workspaceDataset }>
			<WorkspaceIcon name="monthly" />
			<div>
				<strong>{ t( "month" ) }</strong>
				<span>{ t( "count", { count } ) }</span>
				<span>{ t( "browserLocal" ) }</span>
			</div>
		</div>
	);
}

function WorkspaceNavigation( {
	activeSection,
	activeView,
	views,
	pinnedViewIds,
	onNavigate,
	firstItemFocus = false,
}: {
	activeSection: WorkspaceSection;
	activeView: ViewKey;
	views: readonly TransactionViewDefinition[];
	pinnedViewIds: readonly string[];
	onNavigate: ( section: WorkspaceSection ) => void;
	firstItemFocus?: boolean;
} ) {
	const t           = useTranslations( "prototypes.transactionReview" );
	const nav         = useTranslations( "dashboard.navigation" );
	const id          = useId();
	const pinnedViews = pinnedViewIds.flatMap( ( viewId ) => {
		const view = views.find( ( item ) => item.id === viewId );
		return view ? [ view ] : [];
	} );
	return (
		<nav className={ styles.workspaceNavigation } aria-label={ nav( "workspace" ) }>
			<div className={ styles.navGroup } aria-labelledby={ `${ id }-views` }>
				<p id={ `${ id }-views` }>{ t( "review" ) }</p>
				<button
					data-modal-focus={ firstItemFocus ? "" : undefined }
					type            ="button"
					aria-current    ={
						activeSection !== "lookups" && !pinnedViews.some( ( view ) => view.id === activeSection )
							? "page"
							: undefined
					}
					onClick         ={ () => onNavigate( activeView ) }
				>
					<WorkspaceIcon name="daily" />
					<span>{ t( "transactions" ) }</span>
				</button>
			</div>
			<div className={ styles.navGroup } role="group" aria-labelledby={ `${ id }-pinned` }>
				<p id={ `${ id }-pinned` }>{ nav( "pinned" ) }</p>
				{ pinnedViews.length > 0 ? (
					pinnedViews.map( ( view ) => (
						<button
							key         ={ view.id }
							type        ="button"
							aria-current={ activeSection === view.id ? "page" : undefined }
							onClick     ={ () => onNavigate( view.id ) }
						>
							<WorkspaceIcon name={ view.id } />
							<span>{ view.name }</span>
						</button>
					) )
				) : (
					<span className={ styles.pinnedEmptyHint }>{ nav( "pinnedHint" ) }</span>
				) }
			</div>
			<div className={ styles.navGroup } aria-labelledby={ `${ id }-workspace` }>
				<p id={ `${ id }-workspace` }>{ nav( "workspace" ) }</p>
				<button
					type        ="button"
					aria-current={ activeSection === "lookups" ? "page" : undefined }
					onClick     ={ () => onNavigate( "lookups" ) }
				>
					<WorkspaceIcon name="lookups" />
					<span>{ nav( "lookups" ) }</span>
				</button>
			</div>
		</nav>
	);
}

export default function TransactionReviewPrototype() {
	const t                                                       = useTranslations( "prototypes.transactionReview" );
	const nav                                                     = useTranslations( "dashboard.navigation" );
	const workspace                                               = useTranslations( "dashboard.workspace" );
	const charts                                                  = useTranslations( "charts" );
	const validation                                              = useTranslations( "review.validation" );
	const transactionViewDefinitions: TransactionViewDefinition[] = [
		{ id: "daily", name: t( "daily" ), description: t( "dailyDescription" ) },
		{ id: "monthly", name: t( "monthly" ), description: t( "monthlyDescription" ) },
	];
	const [ state, setState ]                                     = useState<PrototypeState>( createDefaultState );
	const lookupIdPrefix                                          = useId().replace( /[^a-z0-9-]/gi, "" );
	const itemIdPrefix                                            = lookupIdPrefix.toLowerCase();
	const [ lookupSequence, setLookupSequence ]                   = useState( 0 );
	const [ activeView, setActiveView ]                           = useState<ViewKey>( "daily" );
	const [ pinnedViewIds, setPinnedViewIds ]                     = useState<string[]>( [ ...initialPinnedViewIds ] );
	const [ activeSection, setActiveSection ]                     = useState<WorkspaceSection>( "daily" );
	const sidebarId                                               = useId();
	const [ sidebarOpen, setSidebarOpen ]                         = useState( true );
	const sidebarToggleLabel                                      = nav( sidebarOpen ? "collapse" : "expand" );
	const [ mobileMenuOpen, setMobileMenuOpen ]                   = useState( false );
	const [ mobileMenuClosing, setMobileMenuClosing ]             = useState( false );
	const mobileMenuId                                            = useId();
	const [ menuOpener, setMenuOpener ]                           = useState<HTMLElement | null>( null );
	const [ ready, setReady ]                                     = useState( false );
	const [ persistEnabled, setPersistEnabled ]                   = useState( true );
	const [ storageMessage, setStorageMessage ]                   = useState<"restoreFailed" | "saveFailed" | "resetFailed" | "">(
		""
	);
	const [ undoSnapshot, setUndoSnapshot ]                       = useState<PrototypeState | null>( null );
	const [ notice, setNotice ]                                   = useState( "" );
	const stateRef                                                = useRef( state );
	const addTableButton                                          = useRef<HTMLButtonElement>( null );
	const addChartButton                                          = useRef<HTMLButtonElement>( null );
	// null chartId is the create flow; the opener gets focus back on close.
	const [ chartEditor, setChartEditor ]                         = useState<{
		chartId: string | null;
		opener: HTMLElement | null;
	} | null>( null );

	useEffect( () => {
		if ( !mobileMenuOpen ) {
			return;
		}
		const mobile         = window.matchMedia( "(max-width: 700px)" );
		const closeOnDesktop = () => {
			if ( !mobile.matches ) {
				setMobileMenuOpen( false );
				setMobileMenuClosing( false );
			}
		};
		mobile.addEventListener( "change", closeOnDesktop );
		return () => mobile.removeEventListener( "change", closeOnDesktop );
	}, [ mobileMenuOpen ] );

	useEffect( () => {
		if ( !mobileMenuClosing ) {
			return;
		}
		const animations = document.getElementById( mobileMenuId )?.getAnimations() ?? [];
		let active       = true;
		void Promise.allSettled( animations.map( ( animation ) => animation.finished ) ).then( () => {
			if ( !active ) {
				return;
			}
			setMobileMenuOpen( false );
			setMobileMenuClosing( false );
		} );
		return () => {
			active = false;
		};
	}, [ mobileMenuClosing, mobileMenuId ] );

	/* eslint-disable react-hooks/set-state-in-effect */
	useEffect( () => {
		try {
			const raw = localStorage.getItem( STORAGE_KEY );
			if ( raw ) {
				const restored   = restoreState( raw );
				stateRef.current = restored;
				setState( restored );
			} else {
				stateRef.current = createDefaultState();
			}
		} catch {
			setPersistEnabled( false );
			setStorageMessage( "restoreFailed" );
		}
		setReady( true );
	}, [] );
	/* eslint-enable react-hooks/set-state-in-effect */

	useEffect( () => {
		stateRef.current = state;
	}, [ state ] );

	useEffect( () => {
		if ( !ready || !persistEnabled ) {
			return;
		}
		try {
			localStorage.setItem( STORAGE_KEY, JSON.stringify( state ) );
			// The status reflects the external browser-storage write caused by this edit.
			// eslint-disable-next-line react-hooks/set-state-in-effect
			setStorageMessage( "" );
		} catch {
			// Report the failed external write while keeping the in-session edit intact.

			setStorageMessage( "saveFailed" );
		}
	}, [ ready, persistEnabled, state ] );

	const changeState                                = ( update: ( current: PrototypeState ) => PrototypeState, undoable = false ) => {
		const previous   = stateRef.current;
		const next       = update( previous );
		stateRef.current = next;
		setState( next );
		setUndoSnapshot( undoable ? previous : null );
		setNotice( "" );
	};
	const undo                                       = () => {
		if ( !undoSnapshot ) {
			return;
		}
		stateRef.current = undoSnapshot;
		setState( undoSnapshot );
		setUndoSnapshot( null );
		setNotice( t( "undone" ) );
	};
	const transactions                               = allTransactions( state );
	const chartDatasets                              = useMemo( () => prototypeChartDatasets( state.categories ), [ state.categories ] );
	const chartRecords                               = useCallback<ChartRecordsSource>(
		( datasetId ) => ( { status: "ready", records: datasetRecords( state, datasetId ) } ),
		[ state ]
	);
	// Create mode has no chart yet; edit mode needs the saved one, and a chart
	// that has disappeared closes its editor.
	const editingChart: ChartItem | undefined | null = !chartEditor
		? null
		: chartEditor.chartId === null
			? undefined
			: ( state.viewLayouts[ activeView ].items.find(
					( item ): item is ChartItem => item.kind === "chart" && item.id === chartEditor.chartId
				) ?? null );
	const pickerViews                                = transactionViewDefinitions.map( ( view ) => ( {
		...view,
		count: transactions.length,
		tableCount: tableItems( state.viewLayouts[ view.id ] ).length,
	} ) );
	const monthlyTotals                              = transactions.reduce<Map<string, number>>( ( totals, row ) => {
		const key = categoryFor( state, row ).category ?? "Uncategorised";
		totals.set( key, ( totals.get( key ) ?? 0 ) + row.amount );
		return totals;
	}, new Map() );
	const monthlyTotal                               = transactions.reduce( ( total, row ) => total + row.amount, 0 );

	const closeMobileMenu = () => {
		if ( !mobileMenuOpen ) {
			return;
		}
		if ( window.matchMedia( "(prefers-reduced-motion: reduce)" ).matches ) {
			setMobileMenuOpen( false );
		} else {
			setMobileMenuClosing( true );
		}
	};
	const navigateTo      = ( section: WorkspaceSection ) => {
		setActiveSection( section );
		if ( section !== "lookups" ) {
			setActiveView( section );
		}
		closeMobileMenu();
	};
	const openMobileMenu  = ( opener: HTMLElement ) => {
		setMenuOpener( opener );
		setMobileMenuOpen( true );
	};
	const createLookup    = ( input: string ) => {
		const name    = input.trim();
		const current = stateRef.current;
		if ( !name ) {
			return validation( "lookupName" );
		}
		if ( name.length > MAX_LOOKUP_NAME_LENGTH ) {
			return validation( "lookupNameLength", { max: MAX_LOOKUP_NAME_LENGTH } );
		}
		if ( allLookups( current ).some( ( item ) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase() ) ) {
			return validation( "lookupNameDuplicate" );
		}
		if ( countUserLookups( current.lookups ) >= MAX_USER_LOOKUPS ) {
			return t( "lookupLimit", { max: MAX_USER_LOOKUPS } );
		}
		let sequence  = lookupSequence;
		let id        = `lookup-${ lookupIdPrefix }-${ sequence.toString( 36 ) }`;
		while ( current.lookups.some( ( item ) => item.id === id ) ) {
			sequence += 1;
			id        = `lookup-${ lookupIdPrefix }-${ sequence.toString( 36 ) }`;
		}
		setLookupSequence( sequence + 1 );
		changeState( ( state ) => ( { ...state, lookups: [ ...state.lookups, { id, name, values: [] } ] } ), true );
		setNotice( t( "lookupCreated", { name } ) );
		return null;
	};
	const renameLookup    = ( id: string, input: string ) => {
		const name    = input.trim();
		const current = stateRef.current;
		if ( id === TRANSACTION_CATEGORIES_LOOKUP_ID ) {
			return t( "fixedCategoryName" );
		}
		if ( !current.lookups.some( ( item ) => item.id === id ) ) {
			return validation( "lookupMissing" );
		}
		if ( !name ) {
			return validation( "lookupName" );
		}
		if ( name.length > MAX_LOOKUP_NAME_LENGTH ) {
			return validation( "lookupNameLength", { max: MAX_LOOKUP_NAME_LENGTH } );
		}
		if (
			allLookups( current ).some(
				( item ) => item.id !== id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase()
			)
		) {
			return validation( "lookupNameDuplicate" );
		}
		changeState(
			( state ) => ( {
				...state,
				lookups: state.lookups.map( ( item ) => ( item.id === id ? { ...item, name } : item ) ),
			} ),
			true
		);
		setNotice( t( "lookupRenamed", { name } ) );
		return null;
	};
	const addLookupValues = ( id: string, input: string ) => {
		const current    = stateRef.current;
		const lookup     = allLookups( current ).find( ( item ) => item.id === id );
		if ( !lookup ) {
			return validation( "lookupMissing" );
		}
		const values     = input
			.split( /\r?\n/ )
			.map( ( item ) => item.trim() )
			.filter( Boolean );
		if ( values.length === 0 ) {
			return validation( "valueRequired" );
		}
		if ( values.some( ( item ) => item.length > MAX_LOOKUP_VALUE_LENGTH ) ) {
			return validation( "valueLength", { max: MAX_LOOKUP_VALUE_LENGTH } );
		}
		if ( lookup.values.length + values.length > MAX_LOOKUP_VALUES ) {
			return validation( "valueLimit", { max: MAX_LOOKUP_VALUES } );
		}
		const normalized = [ ...lookup.values, ...values ].map( ( item ) => item.toLocaleLowerCase() );
		if ( new Set( normalized ).size !== normalized.length ) {
			return validation( "valueDuplicate" );
		}
		changeState( ( state ) => {
			const categories =
				id === TRANSACTION_CATEGORIES_LOOKUP_ID ? [ ...state.categories, ...values ] : state.categories;
			const lookups    =
				id === TRANSACTION_CATEGORIES_LOOKUP_ID
					? state.lookups
					: state.lookups.map( ( item ) =>
							item.id === id ? { ...item, values: [ ...item.values, ...values ] } : item
						);
			return {
				...state,
				categories,
				lookups,
				lookupOptions: createLookupOptionRegistry( { categories, lookups }, state.lookupOptions ),
			};
		}, true );
		setNotice( t( "valuesAdded", { count: values.length, name: lookup.name } ) );
		return null;
	};
	const resetDemo       = () => {
		if ( !window.confirm( t( "resetConfirm" ) ) ) {
			return false;
		}
		try {
			localStorage.removeItem( STORAGE_KEY );
			setStorageMessage( "" );
		} catch {
			setStorageMessage( "resetFailed" );
		}
		const defaults   = createDefaultState();
		stateRef.current = defaults;
		setState( defaults );
		setPersistEnabled( true );
		setUndoSnapshot( null );
		setNotice( t( "resetDone" ) );
		return true;
	};
	const addTable        = () => {
		changeState( ( current ) =>
			withNewTable( current, activeView, itemIdPrefix, ( position ) =>
				t( "numberedTable", { number: position } )
			)
		);
	};
	const updateTable     = ( id: string, changes: Partial<Omit<PrototypeTable, "id">> ) => {
		changeState( ( current ) => ( {
			...current,
			viewLayouts: {
				...current.viewLayouts,
				[ activeView ]: {
					...current.viewLayouts[ activeView ],
					items: current.viewLayouts[ activeView ].items.map( ( item ) =>
						item.kind === "table" && item.id === id ? { ...item, ...changes } : item
					),
				},
			},
		} ) );
	};
	const reorderTable    = ( sourceId: string, targetId: string ) => {
		changeState( ( current ) => {
			const layout      = current.viewLayouts[ activeView ];
			const sourceIndex = layout.items.findIndex( ( item ) => item.id === sourceId );
			const targetIndex = layout.items.findIndex( ( item ) => item.id === targetId );
			if ( sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex ) {
				return current;
			}
			return {
				...current,
				viewLayouts: {
					...current.viewLayouts,
					[ activeView ]: { ...layout, items: arrayMove( layout.items, sourceIndex, targetIndex ) },
				},
			};
		} );
	};
	// Tables and charts leave a view the same way. A view is never empty, so
	// the last item is never offered for removal.
	const removeItem      = ( item: ViewItem ) => {
		const chart  = item.kind === "chart";
		const prompt = chart
			? charts( "removePrompt", { title: item.title } )
			: t( "removeTablePrompt", { title: item.title } );
		if ( !window.confirm( prompt ) ) {
			return false;
		}
		changeState( ( current ) => withoutItem( current, activeView, item.id ) );
		setNotice(
			chart ? charts( "removed", { title: item.title } ) : t( "removedTable", { title: item.title } )
		);
		requestAnimationFrame( () => ( chart ? addChartButton : addTableButton ).current?.focus() );
		return true;
	};
	const saveChart       = ( settings: ChartSettings ) => {
		const editing                        = chartEditor?.chartId ?? null;
		setChartEditor( null );
		if ( editing ) {
			changeState( ( current ) => withUpdatedChart( current, activeView, editing, settings ) );
			setNotice( charts( "saved", { title: settings.title } ) );
			return;
		}
		const created: { id: string | null } = { id: null };
		changeState( ( current ) => {
			const added = withNewChart( current, activeView, itemIdPrefix, settings );
			created.id  = added.id;
			return added.state;
		} );
		if ( created.id === null ) {
			return;
		}
		setNotice( charts( "added", { title: settings.title } ) );
		// The editor returns focus to Add chart as it closes; the new chart's
		// Expand button takes it once the chart has rendered.
		const selector                       = `[data-chart-id="${ created.id }"] [data-chart-expand]`;
		requestAnimationFrame( () =>
			requestAnimationFrame( () => document.querySelector<HTMLElement>( selector )?.focus() )
		);
	};

	return (
		<main data-transaction-workspace className={ styles.workspace } aria-busy={ !ready }>
			<div className={ styles.prototypeBar }>
				<button
					type         ="button"
					className    ={ styles.menuButton }
					aria-label   ={ nav( "menu" ) }
					aria-haspopup="dialog"
					aria-controls={ mobileMenuId }
					aria-expanded={ mobileMenuOpen }
					disabled     ={ !ready }
					onClick      ={ ( event ) => openMobileMenu( event.currentTarget ) }
				>
					<WorkspaceIcon name="menu" />
				</button>
				<Link href="/prototypes/daily-review">{ t( "previous" ) }</Link>
				<span>{ t( "banner" ) }</span>
			</div>
			<div className={ styles.appLayout } data-sidebar-open={ sidebarOpen }>
				{ ready && (
					<button
						type         ="button"
						className    ={ styles.sidebarToggle }
						aria-label   ={ sidebarToggleLabel }
						aria-controls={ sidebarId }
						aria-expanded={ sidebarOpen }
						title        ={ sidebarToggleLabel }
						onClick      ={ () => setSidebarOpen( ( open ) => !open ) }
					>
						<WorkspaceIcon name="collapse" />
						<WorkspaceIcon name="menu" />
					</button>
				) }
				{ ready && (
					<aside
						className  ={ styles.sidebar }
						id         ={ sidebarId }
						aria-label ={ nav( "sidebar" ) }
						aria-hidden={ !sidebarOpen }
						inert      ={ !sidebarOpen }
					>
						<WorkspaceIdentity />
						<WorkspaceNavigation
							activeSection={ activeSection }
							activeView   ={ activeView }
							views        ={ transactionViewDefinitions }
							pinnedViewIds={ pinnedViewIds }
							onNavigate   ={ navigateTo }
						/>
						<WorkspaceDataset count={ transactions.length } />
					</aside>
				) }
				<div className={ styles.mainContent }>
					<header className={ styles.header }>
						<div>
							<p className={ styles.eyebrow }>{ t( "eyebrow" ) }</p>
							<h1>{ activeSection === "lookups" ? nav( "lookups" ) : t( "heading" ) }</h1>
							<p>{ t( activeSection === "lookups" ? "lookupsDescription" : "description" ) }</p>
						</div>
						<div className={ styles.localNote }>
							<span className={ styles.localDot } aria-hidden="true" />
							<span>
								{ !ready
									? t( "loading" )
									: storageMessage || !persistEnabled
										? t( "sessionOnly" )
										: t( "browserOnly" ) }
							</span>
						</div>
					</header>
					{ storageMessage && (
						<p className={ styles.storageError } role="alert">
							{ t( storageMessage ) }
						</p>
					) }
					{ ready && (
						<div className={ styles.viewNavigation } hidden={ activeSection === "lookups" }>
							<ViewPicker
								views            ={ pickerViews }
								activeView       ={ activeView }
								pinnedIds        ={ pinnedViewIds }
								onPinnedIdsChange={ setPinnedViewIds }
								onSelectView     ={ ( id ) => {
									if ( id === "daily" || id === "monthly" ) {
										navigateTo( id );
									}
								} }
								action           ={
									<div className={ styles.viewActions }>
										<Button
											type     ="button"
											className={ styles.addTableButton }
											disabled ={ !canAddItem( state, activeView ) }
											onClick  ={ addTable }
											ref      ={ addTableButton }
										>
											{ workspace( "addTable" ) }
										</Button>
										<Button
											type     ="button"
											className={ styles.addTableButton }
											disabled ={ !canAddItem( state, activeView ) }
											onClick  ={ ( event ) =>
												setChartEditor( { chartId: null, opener: event.currentTarget } )
											}
											ref      ={ addChartButton }
										>
											{ charts( "add" ) }
										</Button>
									</div>
								}
							/>
						</div>
					) }
					{ ready ? (
						<>
							{ activeSection === "lookups" && (
								<LookupLibrary
									state         ={ state }
									onCreateLookup={ createLookup }
									onRenameLookup={ renameLookup }
									onAddValues   ={ addLookupValues }
								/>
							) }
							<div hidden={ activeSection === "lookups" }>
								{ activeView === "monthly" && (
									<section
										className ={ styles.monthlySummary }
										aria-label={ t( "spendingRegion" ) }
									>
										<div className={ styles.totalCard }>
											<h2>{ t( "spending" ) }</h2>
											<strong>{ amountLabel( monthlyTotal ) }</strong>
											<small>{ t( "count", { count: transactions.length } ) }</small>
										</div>
										<div className={ styles.categoryTotals }>
											{ [ ...monthlyTotals ].map( ( [ category, total ] ) => (
												<div key={ category }>
													<span>{ category }</span>
													<strong>{ amountLabel( total ) }</strong>
												</div>
											) ) }
										</div>
									</section>
								) }
								<SortableTableGrid
									key      ={ activeView }
									layout   ={ { tables: state.viewLayouts[ activeView ].items } }
									onReorder={ reorderTable }
								>
									{ ( item, handle ) => {
										if ( item.kind === "chart" ) {
											const dataset = chartDatasets.find(
												( candidate ) => candidate.id === item.config.datasetId
											);
											return dataset ? (
												<ChartPanel
													sortHandle={ handle }
													state     ={ state }
													chart     ={ item }
													dataset   ={ dataset }
													onEdit    ={ ( chartId, opener ) =>
														setChartEditor( { chartId, opener } )
													}
												/>
											) : null;
										}
										return (
											<TransactionTable
												sortHandle     ={ handle }
												state          ={ state }
												activeView     ={ activeView }
												table          ={ item }
												onChange       ={ changeState }
												onManageLookups={ () => navigateTo( "lookups" ) }
												onReset        ={ resetDemo }
												onUndo         ={ undo }
												canUndo        ={ !!undoSnapshot }
												onTableChange  ={ ( changes ) => updateTable( item.id, changes ) }
												onRemove       ={
													canRemoveItem( state, activeView )
														? () => removeItem( item )
														: undefined
												}
											/>
										);
									} }
								</SortableTableGrid>
								<p className={ styles.notice } role="status">
									{ notice }
								</p>
								<footer className={ styles.pageFooter }>
									<span>{ t( "scope" ) }</span>
									<span>{ t( "synthetic" ) }</span>
								</footer>
							</div>
						</>
					) : (
						<div className={ styles.loadingState } role="status">
							{ t( "restoring" ) }
						</div>
					) }
				</div>
			</div>
			{ editingChart !== null && (
				<ChartEditor
					key          ={ chartEditor?.chartId ?? "new" }
					mode         ={ chartEditor?.chartId ? "edit" : "create" }
					datasets     ={ chartDatasets }
					recordsSource={ chartRecords }
					initial      ={ editingChart }
					canRemove    ={ canRemoveItem( state, activeView ) }
					opener       ={ chartEditor?.opener ?? null }
					onSave       ={ saveChart }
					onRemove     ={
						editingChart
							? () => {
									if ( removeItem( editingChart ) ) {
										setChartEditor( null );
									}
								}
							: undefined
					}
					onClose      ={ () => setChartEditor( null ) }
				/>
			) }
			<Modal
				title    ={ nav( "workspaceMenu" ) }
				id       ={ mobileMenuId }
				open     ={ mobileMenuOpen }
				closing  ={ mobileMenuClosing }
				opener   ={ menuOpener }
				onClose  ={ closeMobileMenu }
				className={ styles.mobileDrawer }
				heading  ={ <WorkspaceIdentity /> }
				closeIcon={
					<>
						<WorkspaceIcon name="collapse" />
						<WorkspaceIcon name="menu" />
					</>
				}
			>
				<WorkspaceNavigation
					activeSection={ activeSection }
					activeView   ={ activeView }
					views        ={ transactionViewDefinitions }
					pinnedViewIds={ pinnedViewIds }
					onNavigate   ={ navigateTo }
					firstItemFocus
				/>
				<WorkspaceDataset count={ transactions.length } />
			</Modal>
		</main>
	);
}
