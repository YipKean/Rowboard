"use client";

import { useTranslations } from "next-intl";
import {
	useCallback,
	useEffect,
	useRef,
	useState,
	useId,
	type Dispatch,
	type ReactNode,
	type SetStateAction,
} from "react";
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	pointerWithin,
	useSensor,
	useSensors,
	type CollisionDetection,
	type DragCancelEvent,
	type DragEndEvent,
	type DragOverEvent,
	type DragStartEvent,
} from "@dnd-kit/core";
import {
	arrayMove,
	SortableContext,
	horizontalListSortingStrategy,
	sortableKeyboardCoordinates,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { createPortal } from "react-dom";
import StarIcon from "./StarIcon";
import { ShortcutPreview, SortableShortcut, shortcutSortableId } from "./SortableShortcut";
import { useReducedMotion } from "@/components/ui/motion/sortableMotion";
import {
	HandleIcon,
	SortablePickerRow,
	UnpinnedPickerRow,
	PickerRowPreview,
	pickerSortableId,
	viewSummary,
} from "./PickerRows";
import { useShortcutLayout } from "./useShortcutLayout";
import styles from "./viewPicker.module.css";

import { groupViews, projectVisibleOrder, updateRecentIds, type ViewPickerItem } from "./viewSelection";
export type { ViewPickerItem } from "./viewSelection";
import { lockPageScroll } from "@/components/ui/dialog/scrollLock";
import MobileViewSheet from "./MobileViewSheet";

type ViewPickerMessages = ReturnType<typeof useTranslations<"common.viewPicker">>;

type ViewPickerProps = {
	views: readonly ViewPickerItem[];
	activeView: string;
	onSelectView: ( id: string ) => void;
	initialPinnedIds?: readonly string[];
	pinnedIds?: readonly string[];
	onPinnedIdsChange?: Dispatch<SetStateAction<string[]>>;
	recentIds?: readonly string[];
	action?: ReactNode;
	// With no shortcuts to show, More sits beside the action instead of alone on its own row.
	inlineMore?: boolean;
};

type SortableKind  = "picker" | "shortcut";
type ActiveDrag    = { kind: SortableKind; viewId: string };
type ActiveDragRef = {
	kind: SortableKind;
	viewId: string;
	pointerId?: number;
	ownerDocument: Document;
	cancelRequested: boolean;
};

const pickerExitDurationMs = 150;
function viewIdFromSortableId( id: string, kind: SortableKind ) {
	return id.slice( kind === "picker" ? "picker:".length : "shortcut:".length );
}

const collisionDetection: CollisionDetection = ( args ) =>
	args.pointerCoordinates ? pointerWithin( args ) : closestCenter( args );

function DocumentIcon() {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true">
			<path d="M7 3.75h7.25L18 7.5v12.75H7z" />
			<path d="M14 3.75V8h4M9.75 12h5.5M9.75 15h5.5" />
		</svg>
	);
}

function ChevronIcon() {
	return (
		<svg className={ styles.chevron } viewBox="0 0 20 20" aria-hidden="true">
			<path d="m5 7.5 5 5 5-5" />
		</svg>
	);
}

function useMobilePicker() {
	const [ mobile, setMobile ] = useState( false );

	useEffect( () => {
		const media  = window.matchMedia( "(max-width: 700px)" );
		const update = () => setMobile( media.matches );
		update();
		media.addEventListener( "change", update );
		return () => media.removeEventListener( "change", update );
	}, [] );

	return mobile;
}

function sortableAnnouncements(
	kind: SortableKind,
	orderedIds: readonly string[],
	views: readonly ViewPickerItem[],
	t: ViewPickerMessages
) {
	const nameFor     = ( id: string ) =>
		views.find( ( view ) => view.id === viewIdFromSortableId( id, kind ) )?.name ?? t( "fallbackView" );
	const positionFor = ( id: string ) => orderedIds.indexOf( viewIdFromSortableId( id, kind ) ) + 1;
	const count       = orderedIds.length;

	return {
		onDragStart( { active }: DragStartEvent ) {
			const id = String( active.id );
			return t( "pickedUp", { view: nameFor( id ), position: positionFor( id ), count } );
		},
		onDragOver( { active, over }: DragOverEvent ) {
			const view = nameFor( String( active.id ) );
			return over
				? t( "moved", { view, position: positionFor( String( over.id ) ), count } )
				: t( "outside", { view } );
		},
		onDragEnd( { active, over }: DragEndEvent ) {
			const view = nameFor( String( active.id ) );
			return over
				? t( "dropped", { view, position: positionFor( String( over.id ) ), count } )
				: t( "canceled", { view } );
		},
		onDragCancel( { active }: DragCancelEvent ) {
			return t( "canceled", { view: nameFor( String( active.id ) ) } );
		},
	};
}

export default function ViewPicker( {
	views,
	activeView,
	onSelectView,
	initialPinnedIds,
	pinnedIds: controlledPinnedIds,
	onPinnedIdsChange,
	recentIds: controlledRecentIds,
	action,
	inlineMore = false,
}: ViewPickerProps ) {
	const t                                                                                      = useTranslations( "common.viewPicker" );
	const idPrefix                                                                               = useId();
	const panelId                                                                                = `${ idPrefix }-panel`;
	const titleId                                                                                = `${ idPrefix }-title`;
	const searchId                                                                               = `${ idPrefix }-search`;
	const pinnedLabelId                                                                          = `${ idPrefix }-pinned`;
	const recentLabelId                                                                          = `${ idPrefix }-recent`;
	const otherLabelId                                                                           = `${ idPrefix }-other`;
	const active                                                                                 = views.find( ( view ) => view.id === activeView ) ?? views[ 0 ];
	const mobile                                                                                 = useMobilePicker();
	const reducedMotion                                                                          = useReducedMotion();
	const pointerSensor                                                                          = useSensor( PointerSensor, { activationConstraint: { distance: 6 } } );
	const keyboardSensor                                                                         = useSensor( KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates } );
	const sensors                                                                                = useSensors( pointerSensor, keyboardSensor );
	const [ internalPinnedIds, setInternalPinnedIds ]                                            = useState( () => {
		const availableIds = new Set( views.map( ( view ) => view.id ) );
		return [ ...new Set( initialPinnedIds ?? [] ) ].filter( ( id ) => availableIds.has( id ) );
	} );
	const hasControlledPins                                                                      = controlledPinnedIds !== undefined && onPinnedIdsChange !== undefined;
	const pinnedIds                                                                              = hasControlledPins ? controlledPinnedIds : internalPinnedIds;
	const setPinnedIds                                                                           = hasControlledPins ? onPinnedIdsChange : setInternalPinnedIds;
	const [ internalRecentIds, setInternalRecentIds ]                                            = useState<string[]>( [] );
	const recentIds                                                                              = controlledRecentIds ?? internalRecentIds;
	const { visiblePinnedIds, setVisiblePinnedIds, shortcutRowRef, measureMoreRef, measureRefs } =
		useShortcutLayout( active.id, pinnedIds );
	const [ open, setOpen ]                                                                      = useState( false );
	const [ closing, setClosing ]                                                                = useState( false );
	const [ search, setSearch ]                                                                  = useState( "" );
	const [ arranging, setArranging ]                                                            = useState( false );
	const [ activeDrag, setActiveDrag ]                                                          = useState<ActiveDrag | null>( null );
	const [ overlayContainer, setOverlayContainer ]                                              = useState<HTMLDivElement | null>( null );
	const popoverRef                                                                             = useRef<HTMLDivElement | null>( null );
	const openerRef                                                                              = useRef<HTMLElement | null>( null );
	const closeTimeoutRef                                                                        = useRef<number | null>( null );
	const closingRef                                                                             = useRef( false );
	const activeButtonRef                                                                        = useRef<HTMLButtonElement | null>( null );
	const moreButtonRef                                                                          = useRef<HTMLButtonElement | null>( null );
	const pickerDialogRef                                                                        = useRef<HTMLDialogElement | null>( null );
	const pickerPanelRef                                                                         = useRef<HTMLDivElement | null>( null );
	const searchRef                                                                              = useRef<HTMLInputElement | null>( null );
	const activeDragRef                                                                          = useRef<ActiveDragRef | null>( null );
	const cancelledDragRef                                                                       = useRef( false );

	const focusOpener = useCallback( () => {
		const opener = openerRef.current;
		( opener?.isConnected ? opener : moreButtonRef.current )?.focus();
	}, [] );

	const finishDrag = useCallback( () => {
		activeDragRef.current    = null;
		cancelledDragRef.current = false;
		setActiveDrag( null );
	}, [] );

	const cancelActiveDrag = useCallback( () => {
		const drag               = activeDragRef.current;
		if ( !drag ) {
			return;
		}
		drag.cancelRequested     = true;
		cancelledDragRef.current = true;
		setActiveDrag( null );
		if ( drag.pointerId !== undefined ) {
			drag.ownerDocument.dispatchEvent(
				new PointerEvent( "pointercancel", {
					bubbles: true,
					cancelable: true,
					pointerId: drag.pointerId,
				} )
			);
		} else {
			drag.ownerDocument.dispatchEvent(
				new KeyboardEvent( "keydown", {
					bubbles: true,
					cancelable: true,
					code: "Escape",
					key: "Escape",
				} )
			);
		}
		activeDragRef.current    = null;
	}, [] );

	const startDrag = useCallback( ( kind: SortableKind, event: DragStartEvent ) => {
		const activatorEvent     = event.activatorEvent;
		const target             = activatorEvent.target;
		const ownerDocument      = target instanceof Node ? ( target.ownerDocument ?? document ) : document;
		const pointerId          =
			typeof PointerEvent !== "undefined" && activatorEvent instanceof PointerEvent
				? activatorEvent.pointerId
				: undefined;
		const nextDrag           = {
			kind,
			viewId: viewIdFromSortableId( String( event.active.id ), kind ),
			pointerId,
			ownerDocument,
			cancelRequested: false,
		};
		cancelledDragRef.current = false;
		activeDragRef.current    = nextDrag;
		setActiveDrag( { kind, viewId: nextDrag.viewId } );
	}, [] );

	const finishOrReorder = useCallback(
		( kind: SortableKind, event: DragEndEvent, visibleOrder: readonly string[] ) => {
			const cancelled        = cancelledDragRef.current || activeDragRef.current?.cancelRequested === true;
			const sourceId         = viewIdFromSortableId( String( event.active.id ), kind );
			const targetId         = event.over ? viewIdFromSortableId( String( event.over.id ), kind ) : null;
			finishDrag();
			if (
				cancelled ||
				!targetId ||
				sourceId === targetId ||
				!visibleOrder.includes( sourceId ) ||
				!visibleOrder.includes( targetId )
			) {
				return;
			}
			const sourceIndex      = visibleOrder.indexOf( sourceId );
			const targetIndex      = visibleOrder.indexOf( targetId );
			const nextVisibleOrder = arrayMove( [ ...visibleOrder ], sourceIndex, targetIndex );
			if ( kind === "shortcut" ) {
				// Keep rendered order aligned before fit measurement runs again.
				setVisiblePinnedIds( nextVisibleOrder );
			}
			setPinnedIds( ( current ) => projectVisibleOrder( current, visibleOrder, nextVisibleOrder ) );
		},
		[ finishDrag, setPinnedIds ]
	);

	const cancelDrop = useCallback(
		() => cancelledDragRef.current || activeDragRef.current?.cancelRequested === true,
		[]
	);

	const finishMobileClose = useCallback( () => {
		if ( !closingRef.current ) {
			return;
		}
		closingRef.current = false;
		setClosing( false );
		if ( pickerDialogRef.current?.open ) {
			pickerDialogRef.current.close();
		}
		setOpen( false );
		window.requestAnimationFrame( focusOpener );
	}, [ focusOpener ] );

	const closePicker = useCallback( () => {
		cancelActiveDrag();
		if ( closingRef.current ) {
			return;
		}
		if ( mobile ) {
			if ( closeTimeoutRef.current !== null ) {
				window.clearTimeout( closeTimeoutRef.current );
				closeTimeoutRef.current = null;
			}
			closingRef.current = true;
			setClosing( true );
			return;
		}
		closingRef.current      = true;
		setClosing( true );
		window.requestAnimationFrame( focusOpener );
		closeTimeoutRef.current = window.setTimeout( () => {
			closeTimeoutRef.current = null;
			closingRef.current      = false;
			setClosing( false );
			setOpen( false );
		}, pickerExitDurationMs );
	}, [ cancelActiveDrag, focusOpener, mobile ] );

	const openPicker = useCallback( ( opener: HTMLElement ) => {
		if ( closeTimeoutRef.current !== null ) {
			window.clearTimeout( closeTimeoutRef.current );
			closeTimeoutRef.current = null;
		}
		closingRef.current = false;
		setClosing( false );
		openerRef.current  = opener;
		setSearch( "" );
		setOpen( true );
	}, [] );

	const togglePicker = useCallback(
		( opener: HTMLElement ) => {
			if ( open && !closingRef.current ) {
				closePicker();
			} else {
				openPicker( opener );
			}
		},
		[ closePicker, open, openPicker ]
	);

	useEffect(
		() => () => {
			if ( closeTimeoutRef.current !== null ) {
				window.clearTimeout( closeTimeoutRef.current );
			}
		},
		[]
	);

	useEffect( () => {
		if ( !closingRef.current ) {
			return;
		}
		if ( closeTimeoutRef.current !== null ) {
			window.clearTimeout( closeTimeoutRef.current );
			closeTimeoutRef.current = null;
		}
		closingRef.current = false;
		setClosing( false );
	}, [ mobile ] );

	useEffect( () => {
		if ( !open ) {
			return;
		}
		const unlockPageScroll     = mobile ? lockPageScroll() : undefined;
		const dialog               = pickerDialogRef.current;
		if ( mobile && dialog && !dialog.open ) {
			dialog.showModal();
		}
		if ( !mobile && dialog?.open ) {
			dialog.close();
		}
		const frame                = window.requestAnimationFrame( () => {
			if ( !mobile ) {
				searchRef.current?.focus();
			}
		} );
		const updateViewportHeight = () => {
			const popover    = popoverRef.current;
			if ( popover ) {
				const anchor = shortcutRowRef.current?.getBoundingClientRect();
				if ( anchor ) {
					const popoverWidth      = popover.getBoundingClientRect().width;
					const left              = Math.max( 12, Math.min( anchor.left, window.innerWidth - popoverWidth - 12 ) );
					const top               = Math.max( 12, Math.min( anchor.bottom + 10, window.innerHeight - 240 ) );
					popover.style.top       = `${ top }px`;
					popover.style.left      = `${ left }px`;
					const opener            = openerRef.current?.getBoundingClientRect();
					if ( opener ) {
						const originX = Math.max(
							0,
							Math.min( popoverWidth, opener.left + opener.width / 2 - left )
						);
						popover.style.setProperty( "--picker-transform-origin", `${ originX }px 0px` );
					}
					popover.style.maxHeight = `${ Math.min( 640, window.innerHeight - top - 12 ) }px`;
				}
			}
			if ( !dialog ) {
				return;
			}
			dialog.style.top = `${ window.visualViewport?.offsetTop ?? 0 }px`;
			dialog.style.setProperty(
				"--picker-viewport-height",
				`${ window.visualViewport?.height ?? window.innerHeight }px`
			);
		};
		updateViewportHeight();
		window.visualViewport?.addEventListener( "resize", updateViewportHeight );
		window.visualViewport?.addEventListener( "scroll", updateViewportHeight );
		window.addEventListener( "resize", updateViewportHeight );
		window.addEventListener( "scroll", updateViewportHeight, true );
		const escape               = ( event: KeyboardEvent ) => {
			if ( event.key !== "Escape" ) {
				return;
			}
			if ( closingRef.current ) {
				event.preventDefault();
				return;
			}
			if ( activeDragRef.current ) {
				if ( activeDragRef.current.pointerId !== undefined ) {
					event.preventDefault();
					event.stopPropagation();
					cancelActiveDrag();
				}
				return;
			}
			event.preventDefault();
			closePicker();
		};
		document.addEventListener( "keydown", escape, true );
		const outside              = ( event: PointerEvent ) => {
			if (
				!mobile &&
				pickerPanelRef.current &&
				!pickerPanelRef.current.contains( event.target as Node ) &&
				!activeButtonRef.current?.contains( event.target as Node ) &&
				!moreButtonRef.current?.contains( event.target as Node )
			) {
				closePicker();
			}
		};
		document.addEventListener( "pointerdown", outside );
		return () => {
			unlockPageScroll?.();
			window.cancelAnimationFrame( frame );
			window.visualViewport?.removeEventListener( "resize", updateViewportHeight );
			window.visualViewport?.removeEventListener( "scroll", updateViewportHeight );
			document.removeEventListener( "keydown", escape, true );
			window.removeEventListener( "resize", updateViewportHeight );
			window.removeEventListener( "scroll", updateViewportHeight, true );
			document.removeEventListener( "pointerdown", outside );
		};
	}, [ cancelActiveDrag, closePicker, mobile, open ] );

	useEffect( () => {
		if ( open || !pickerDialogRef.current?.open ) {
			return;
		}
		pickerDialogRef.current.close();
	}, [ open ] );

	const movePinned = useCallback(
		( id: string, offset: -1 | 1 ) => {
			cancelActiveDrag();
			setPinnedIds( ( current ) => {
				const index                       = current.indexOf( id );
				const target                      = index + offset;
				if ( index < 0 || target < 0 || target >= current.length ) {
					return current;
				}
				const next                        = [ ...current ];
				[ next[ index ], next[ target ] ] = [ next[ target ], next[ index ] ];
				return next;
			} );
		},
		[ cancelActiveDrag, setPinnedIds ]
	);

	const togglePinned = useCallback(
		( id: string ) => {
			cancelActiveDrag();
			setPinnedIds( ( current ) =>
				current.includes( id ) ? current.filter( ( item ) => item !== id ) : [ ...current, id ]
			);
		},
		[ cancelActiveDrag, setPinnedIds ]
	);

	useEffect( () => cancelActiveDrag(), [ cancelActiveDrag, mobile ] );

	useEffect( () => {
		if ( open ) {
			return;
		}
		cancelActiveDrag();
	}, [ cancelActiveDrag, open ] );

	const { filteredViews, pinnedViews, recentViews, otherViews, remainingViews } = groupViews(
		views,
		search,
		pinnedIds,
		recentIds
	);
	const pickerPinnedIds                                                         = pinnedViews.map( ( view ) => view.id );

	useEffect( () => {
		const drag         = activeDragRef.current;
		if ( !drag ) {
			return;
		}
		const currentOrder = drag.kind === "picker" ? pickerPinnedIds : visiblePinnedIds;
		if ( !currentOrder.includes( drag.viewId ) || ( drag.kind === "shortcut" && drag.viewId === active.id ) ) {
			cancelActiveDrag();
		}
	}, [ active.id, activeDrag, cancelActiveDrag, pickerPinnedIds, visiblePinnedIds ] );

	const selectView    = ( id: string ) => {
		cancelActiveDrag();
		if ( controlledRecentIds === undefined ) {
			setInternalRecentIds( ( current ) => updateRecentIds( current, id ) );
		}
		onSelectView( id );
		if ( open ) {
			closePicker();
		} else {
			window.requestAnimationFrame( () => activeButtonRef.current?.focus() );
		}
	};
	const overlayTarget =
		mobile && open ? overlayContainer : typeof document === "undefined" ? null : document.body;
	const previewView   = activeDrag ? views.find( ( view ) => view.id === activeDrag.viewId ) : undefined;

	const pinnedSection           = pinnedViews.length > 0 && (
		<section className={ styles.pickerSection } aria-labelledby={ pinnedLabelId }>
			<div className={ styles.sectionLabel } id={ pinnedLabelId }>
				{ t( "pinned" ) }
			</div>
			<button
				type        ="button"
				className   ={ styles.arrangeButton }
				aria-pressed={ arranging }
				onClick     ={ () => setArranging( !arranging ) }
			>
				{ t( arranging ? "doneArranging" : "arrange" ) }
			</button>
			<DndContext
				sensors           ={ sensors }
				collisionDetection={ collisionDetection }
				cancelDrop        ={ cancelDrop }
				onDragStart       ={ ( event ) => startDrag( "picker", event ) }
				onDragEnd         ={ ( event ) => finishOrReorder( "picker", event, pickerPinnedIds ) }
				onDragCancel      ={ finishDrag }
				accessibility     ={ {
					announcements: sortableAnnouncements( "picker", pickerPinnedIds, views, t ),
					screenReaderInstructions: { draggable: t( "dragInstructions" ) },
				} }
			>
				<SortableContext
					items   ={ pickerPinnedIds.map( pickerSortableId ) }
					strategy={ verticalListSortingStrategy }
				>
					{ pinnedViews.map( ( view, index ) => (
						<SortablePickerRow
							key           ={ view.id }
							view          ={ view }
							entryIndex    ={ index }
							selected      ={ active.id === view.id }
							arranging     ={ arranging }
							pinnedIndex   ={ pinnedIds.indexOf( view.id ) }
							pinnedCount   ={ pinnedIds.length }
							onSelect      ={ () => selectView( view.id ) }
							onTogglePinned={ () => togglePinned( view.id ) }
							onMove        ={ ( offset ) => movePinned( view.id, offset ) }
						/>
					) ) }
				</SortableContext>
				{ overlayTarget &&
					createPortal(
						<DragOverlay
							dropAnimation={
								reducedMotion ? null : { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }
							}
						>
							{ activeDrag?.kind === "picker" && previewView && (
								<PickerRowPreview view={ previewView } />
							) }
						</DragOverlay>,
						overlayTarget
					) }
			</DndContext>
		</section>
	);
	const recentSection           = (
		<section className={ styles.pickerSection } aria-labelledby={ recentLabelId }>
			<div className={ styles.sectionLabel } id={ recentLabelId }>
				{ t( "recent" ) }
			</div>
			{ recentViews.length > 0 ? (
				recentViews.map( ( view, index ) => (
					<UnpinnedPickerRow
						key       ={ view.id }
						view      ={ view }
						entryIndex={ pinnedViews.length + index }
						selected  ={ active.id === view.id }
						onSelect  ={ () => selectView( view.id ) }
						onPin     ={ () => togglePinned( view.id ) }
					/>
				) )
			) : (
				<p className={ styles.emptyRecent }>
					{ search.trim()
						? t( "noRecentMatch" )
						: recentIds.length > 0
							? t( "pinnedAbove" )
							: t( "noRecent" ) }
				</p>
			) }
		</section>
	);
	const mobileOtherSection      = otherViews.length > 0 && (
		<section className={ styles.pickerSection } aria-labelledby={ otherLabelId }>
			<div className={ styles.sectionLabel } id={ otherLabelId }>
				{ t( "other" ) }
			</div>
			{ otherViews.map( ( view, index ) => (
				<UnpinnedPickerRow
					key       ={ view.id }
					view      ={ view }
					entryIndex={ index }
					selected  ={ active.id === view.id }
					onSelect  ={ () => selectView( view.id ) }
					onPin     ={ () => togglePinned( view.id ) }
				/>
			) ) }
		</section>
	);
	const desktopRemainingSection = (
		<section className={ styles.pickerSection } aria-labelledby={ otherLabelId }>
			<div className={ styles.sectionLabel } id={ otherLabelId }>
				{ t( "other" ) }
			</div>
			{ remainingViews.length > 0 ? (
				remainingViews.map( ( view, index ) => (
					<UnpinnedPickerRow
						key       ={ view.id }
						view      ={ view }
						entryIndex={ pinnedViews.length + recentViews.length + index }
						selected  ={ active.id === view.id }
						onSelect  ={ () => selectView( view.id ) }
						onPin     ={ () => togglePinned( view.id ) }
					/>
				) )
			) : (
				<p className={ styles.emptyRecent }>
					{ search.trim() ? t( "noOtherMatch" ) : t( "pinnedAndRecent" ) }
				</p>
			) }
		</section>
	);

	const pickerBody = (
		<div className={ styles.pickerPanel } id={ panelId } ref={ pickerPanelRef }>
			<div className={ styles.pickerHeader }>
				<div>
					<h2 id={ titleId }>{ t( "choose" ) }</h2>
					<p>{ t( "description" ) }</p>
				</div>
				<button
					className ={ styles.pickerClose }
					type      ="button"
					aria-label={ t( "close" ) }
					onClick   ={ closePicker }
				>
					<span aria-hidden="true">×</span>
				</button>
			</div>
			<div className={ styles.pickerSearchWrap }>
				<label className={ styles.srOnly } htmlFor={ searchId }>
					{ t( "search" ) }
				</label>
				<input
					ref        ={ searchRef }
					className  ={ styles.pickerSearch }
					id         ={ searchId }
					value      ={ search }
					placeholder={ t( "searchAll" ) }
					onChange   ={ ( event ) => {
						cancelActiveDrag();
						setSearch( event.target.value );
					} }
				/>
			</div>
			<div className={ styles.pickerList }>
				{ mobile ? (
					<>
						{ pinnedSection }
						{ mobileOtherSection }
						{ pinnedViews.length === 0 && otherViews.length === 0 && (
							<p className={ styles.emptySearch }>{ t( "noMatches", { search } ) }</p>
						) }
					</>
				) : filteredViews.length === 0 ? (
					<p className={ styles.emptySearch }>{ t( "noMatches", { search } ) }</p>
				) : (
					<div className={ styles.desktopColumns }>
						<div className={ styles.desktopColumn }>
							{ pinnedSection }
							{ recentSection }
						</div>
						<div className={ styles.desktopColumn }>{ desktopRemainingSection }</div>
					</div>
				) }
			</div>
		</div>
	);

	const moreBeside = inlineMore && !visiblePinnedIds.length;
	const moreClass  = [ styles.moreButton, inlineMore && styles.moreDots, moreBeside && styles.moreBeside ]
		.filter( Boolean )
		.join( " " );
	const moreButton = (
		<button
			ref          ={ moreButtonRef }
			className    ={ moreClass }
			type         ="button"
			aria-label   ={ inlineMore ? t( "more" ) : undefined }
			aria-expanded={ open && !closing }
			aria-controls={ panelId }
			onClick      ={ ( event ) => togglePicker( event.currentTarget ) }
		>
			{ inlineMore ? "⋯" : t( "more" ) }
		</button>
	);

	return (
		<nav className={ styles.pickerRoot } aria-label={ t( "savedViews" ) }>
			<div className={ styles.activeRow } data-has-action={ !!action }>
				<button
					ref          ={ activeButtonRef }
					className    ={ styles.activeCard }
					type         ="button"
					aria-expanded={ open && !closing }
					aria-controls={ panelId }
					onClick      ={ ( event ) => togglePicker( event.currentTarget ) }
				>
					<span className={ styles.documentIcon }>
						<DocumentIcon />
					</span>
					<span className={ styles.activeText }>
						<strong>{ active.name }</strong>
						<span>{ viewSummary( active, t ) }</span>
					</span>
					<ChevronIcon />
				</button>
				{ action }
				{ moreBeside && moreButton }
			</div>
			<div
				className ={ styles.shortcutRow }
				data-empty={ moreBeside || undefined }
				ref       ={ shortcutRowRef }
				aria-label={ t( "shortcuts" ) }
			>
				<DndContext
					sensors           ={ sensors }
					collisionDetection={ collisionDetection }
					cancelDrop        ={ cancelDrop }
					onDragStart       ={ ( event ) => startDrag( "shortcut", event ) }
					onDragEnd         ={ ( event ) => finishOrReorder( "shortcut", event, visiblePinnedIds ) }
					onDragCancel      ={ finishDrag }
					accessibility     ={ {
						announcements: sortableAnnouncements( "shortcut", visiblePinnedIds, views, t ),
						screenReaderInstructions: { draggable: t( "dragInstructions" ) },
					} }
				>
					<SortableContext
						items   ={ visiblePinnedIds.map( shortcutSortableId ) }
						strategy={ horizontalListSortingStrategy }
					>
						{ visiblePinnedIds.map( ( id ) => {
							const view = views.find( ( item ) => item.id === id );
							if ( !view ) {
								return null;
							}
							return (
								<SortableShortcut
									key     ={ view.id }
									view    ={ view }
									onSelect={ () => selectView( view.id ) }
								/>
							);
						} ) }
					</SortableContext>
					{ overlayTarget &&
						createPortal(
							<DragOverlay
								dropAnimation={
									reducedMotion
										? null
										: { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }
								}
							>
								{ activeDrag?.kind === "shortcut" && previewView && (
									<ShortcutPreview view={ previewView } />
								) }
							</DragOverlay>,
							overlayTarget
						) }
				</DndContext>
				{ !moreBeside && moreButton }
			</div>
			<div className={ styles.measureStrip } aria-hidden="true">
				{ pinnedIds
					.filter( ( id ) => id !== active.id )
					.map( ( id ) => {
						const view = views.find( ( item ) => item.id === id );
						if ( !view ) {
							return null;
						}
						return (
							<span
								className={ styles.shortcutItem }
								key      ={ id }
								ref      ={ ( element ) => {
									measureRefs.current[ id ] = element;
								} }
							>
								<span className={ styles.shortcutSelect }>
									<StarIcon filled />
									<span>{ view.name }</span>
									{ view.count !== undefined && (
										<span className={ styles.shortcutCount }>{ view.count }</span>
									) }
								</span>
								<span className={ styles.shortcutHandle }>
									<HandleIcon />
								</span>
							</span>
						);
					} ) }
			</div>
			<button
				ref        ={ measureMoreRef }
				className  ={ `${ styles.moreButton } ${ styles.measureMore }` }
				aria-hidden="true"
				tabIndex   ={ -1 }
				type       ="button"
			>
				{ t( "more" ) }
			</button>
			{ open && !mobile && (
				<div
					className      ={ styles.pickerPopover }
					data-state     ={ closing ? "closing" : "open" }
					aria-hidden    ={ closing || undefined }
					inert          ={ closing }
					ref            ={ popoverRef }
					role           ="dialog"
					aria-modal     ="false"
					aria-labelledby={ titleId }
				>
					{ pickerBody }
				</div>
			) }
			<dialog
				ref            ={ pickerDialogRef }
				className      ={ styles.pickerDialog }
				aria-labelledby={ titleId }
				onCancel       ={ ( event ) => {
					event.preventDefault();
					closePicker();
				} }
				onClick        ={ ( event ) => {
					if ( event.target === event.currentTarget ) {
						closePicker();
					}
				} }
			>
				{ mobile && open && (
					<MobileViewSheet
						closing      ={ closing }
						reducedMotion={ reducedMotion }
						contentId    ={ panelId }
						onDismiss    ={ closePicker }
						onExited     ={ finishMobileClose }
					>
						{ pickerBody }
					</MobileViewSheet>
				) }
				<div className={ styles.overlayHost } ref={ setOverlayContainer } />
			</dialog>
		</nav>
	);
}
