"use client";

import { useTranslations } from "next-intl";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type PointerEvent,
	type ReactNode,
} from "react";
import { afterMotion } from "@/components/ui/motion/afterMotion";
import styles from "./viewPicker.module.css";

type MobileViewSheetProps = {
	closing: boolean;
	reducedMotion: boolean;
	contentId: string;
	onDismiss: () => void;
	onExited: () => void;
	children: ReactNode;
};

type SheetDrag = {
	pointerId: number;
	startY: number;
	startOffset: number;
	offset: number;
	lastTime: number;
	velocity: number;
	moved: boolean;
	samples: { y: number; time: number }[];
};

// How the sheet travels: with the finger, on its own from rest, away, or on from a released drag.
type SheetMotion = "none" | "enter" | "exit" | "release";

const HANDLE_HEIGHT = 40;

export default function MobileViewSheet( {
	closing,
	reducedMotion,
	contentId,
	onDismiss,
	onExited,
	children,
}: MobileViewSheetProps ) {
	const t                         = useTranslations( "common.viewPicker" );
	const [ expanded, setExpanded ] = useState( true );
	const sheetRef                  = useRef<HTMLDivElement | null>( null );
	const backdropRef               = useRef<HTMLDivElement | null>( null );
	const contentRef                = useRef<HTMLDivElement | null>( null );
	const dragRef                   = useRef<SheetDrag | null>( null );
	const skipClickRef              = useRef( false );
	const expandedRef               = useRef( true );
	const closingRef                = useRef( closing );
	const releasedRef               = useRef( false );
	const boundsRef                 = useRef( { height: 0, compactOffset: 0 } );
	const fitRef                    = useRef( { hidden: 0, spare: 0 } );
	const cancelRestRef             = useRef( () => {} );
	useLayoutEffect( () => {
		closingRef.current = closing;
	}, [ closing ] );

	// Only the transform and the backdrop's opacity change while the sheet travels, so the browser
	// can run it without laying out the view list on each frame.
	const place = useCallback(
		( offset: number, sheetMotion: SheetMotion, opacity = 1 ) => {
			const sheet             = sheetRef.current;
			const backdrop          = backdropRef.current;
			if ( !sheet || !backdrop ) {
				return;
			}
			const motion            = reducedMotion ? "none" : sheetMotion;
			sheet.dataset.motion    = motion;
			backdrop.dataset.motion = motion;
			sheet.style.transform   = `translate3d(0, ${ offset }px, 0)`;
			backdrop.style.opacity  = String( opacity );
		},
		[ reducedMotion ]
	);

	// The list is full height whenever the sheet moves. It gives up the `hidden` part only at rest in
	// the compact position, where its last view must stay reachable. `spare` is empty space after the
	// last view.
	const fitContent = useCallback( ( hidden: number, spare = 0 ) => {
		cancelRestRef.current();
		fitRef.current = { hidden, spare };
		const content  = contentRef.current;
		content?.style.setProperty( "height", `${ boundsRef.current.height - hidden - HANDLE_HEIGHT }px` );
		content?.style.setProperty( "--sheet-spare", `${ spare }px` );
	}, [] );

	// Growing the list would scroll it back when it is near its end. As much spare space as it gains
	// keeps the views where they are.
	const growContent = useCallback( () => {
		const { hidden, spare } = fitRef.current;
		fitContent( 0, hidden || spare );
	}, [ fitContent ] );

	// An expanding sheet has no use for the spare space, so the views slide down into it with the sheet.
	const closeSpare = useCallback( () => {
		const sheet                                            = sheetRef.current;
		const list                                             = contentRef.current?.querySelector( `.${ styles.pickerList }` );
		if ( !sheet || !list ) {
			return;
		}
		const before                                           = list.scrollTop;
		fitContent( 0 );
		const moved                                            = before - list.scrollTop;
		if ( !moved || reducedMotion ) {
			return;
		}
		const { transitionDuration, transitionTimingFunction } = getComputedStyle( sheet );
		for ( const section of list.children ) {
			section.animate( [ { transform: `translateY(${ -moved }px)` }, { transform: "none" } ], {
				duration: parseFloat( transitionDuration ) * 1000,
				easing: transitionTimingFunction,
			} );
		}
	}, [ fitContent, reducedMotion ] );

	const settle = useCallback(
		( nextExpanded: boolean, sheetMotion: SheetMotion = "enter" ) => {
			const offset          = nextExpanded ? 0 : boundsRef.current.compactOffset;
			expandedRef.current   = nextExpanded;
			setExpanded( nextExpanded );
			growContent();
			place( offset, sheetMotion );
			if ( nextExpanded ) {
				closeSpare();
			}
			cancelRestRef.current = afterMotion( sheetRef.current, () => fitContent( offset ) );
		},
		[ closeSpare, fitContent, growContent, place ]
	);

	useLayoutEffect( () => {
		let entrance = 0;
		const resize = ( initial: boolean ) => {
			const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
			const height         = Math.round( viewportHeight * 0.92 );
			const compactHeight  = Math.min( height, Math.max( 320, Math.round( viewportHeight * 0.6 ) ) );
			boundsRef.current    = { height, compactOffset: height - compactHeight };
			sheetRef.current?.style.setProperty( "--sheet-height", `${ height }px` );
			dragRef.current      = null;
			const offset         = expandedRef.current ? 0 : height - compactHeight;
			window.cancelAnimationFrame( entrance );
			fitContent( offset );
			if ( closingRef.current ) {
				onExited();
				return;
			}
			if ( !initial || reducedMotion ) {
				place( offset, "none" );
				return;
			}
			// The dialog opens after this effect, and a transition needs a drawn starting position.
			place( height, "none", 0 );
			entrance             = window.requestAnimationFrame( () => {
				sheetRef.current?.getBoundingClientRect();
				place( offset, "enter" );
			} );
		};
		const update = () => resize( false );
		resize( true );
		window.addEventListener( "resize", update );
		window.visualViewport?.addEventListener( "resize", update );
		return () => {
			window.cancelAnimationFrame( entrance );
			cancelRestRef.current();
			dragRef.current = null;
			window.removeEventListener( "resize", update );
			window.visualViewport?.removeEventListener( "resize", update );
		};
	}, [ fitContent, onExited, place, reducedMotion ] );

	useEffect( () => {
		if ( !closing ) {
			return;
		}
		dragRef.current = null;
		cancelRestRef.current();
		place( boundsRef.current.height, releasedRef.current ? "release" : "exit", 0 );
		return afterMotion( sheetRef.current, onExited );
	}, [ closing, onExited, place ] );

	const startDrag = ( event: PointerEvent<HTMLButtonElement> ) => {
		if ( closing || !event.isPrimary || event.button !== 0 || dragRef.current ) {
			return;
		}
		const sheet          = event.currentTarget.parentElement as HTMLElement;
		const startOffset    = new DOMMatrixReadOnly( getComputedStyle( sheet ).transform ).m42;
		releasedRef.current  = false;
		skipClickRef.current = false;
		dragRef.current      = {
			pointerId: event.pointerId,
			startY: event.clientY,
			startOffset,
			offset: startOffset,
			lastTime: event.timeStamp,
			velocity: 0,
			moved: false,
			samples: [ { y: event.clientY, time: event.timeStamp } ],
		};
		growContent();
		place( startOffset, "none" );
		event.currentTarget.setPointerCapture( event.pointerId );
	};

	const moveDrag = ( event: PointerEvent<HTMLButtonElement> ) => {
		const drag    = dragRef.current;
		if ( !drag || drag.pointerId !== event.pointerId ) {
			return;
		}
		const delta   = event.clientY - drag.startY;
		drag.moved  ||= Math.abs( delta ) > 6;
		drag.samples.push( { y: event.clientY, time: event.timeStamp } );
		while ( drag.samples.length > 2 && drag.samples[ 1 ].time < event.timeStamp - 80 ) {
			drag.samples.shift();
		}
		const first   = drag.samples[ 0 ];
		const elapsed = event.timeStamp - first.time;
		if ( elapsed > 0 ) {
			drag.velocity = ( event.clientY - first.y ) / elapsed;
		}
		drag.lastTime = event.timeStamp;
		const offset  = drag.startOffset + delta;
		const height  = boundsRef.current.height;
		drag.offset   =
			offset < 0
				? offset / ( 1 + Math.abs( offset ) / 32 )
				: offset > height
					? height + ( offset - height ) / ( 1 + ( offset - height ) / 32 )
					: offset;
		place( drag.offset, "none" );
	};

	const finishDrag = ( event: PointerEvent<HTMLButtonElement>, cancelled = false ) => {
		const drag                      = dragRef.current;
		if ( !drag || drag.pointerId !== event.pointerId ) {
			return;
		}
		dragRef.current                 = null;
		skipClickRef.current            = drag.moved;
		if ( event.currentTarget.hasPointerCapture( event.pointerId ) ) {
			event.currentTarget.releasePointerCapture( event.pointerId );
		}
		if ( cancelled || !drag.moved ) {
			settle( expandedRef.current, "release" );
			return;
		}
		const velocity                  = event.timeStamp - drag.lastTime > 80 ? 0 : drag.velocity;
		const { height, compactOffset } = boundsRef.current;
		const projected                 = drag.offset + velocity * 120;
		if ( projected > ( compactOffset + height ) / 2 ) {
			releasedRef.current = true;
			onDismiss();
		} else {
			settle( projected < compactOffset / 2, "release" );
		}
	};

	return (
		<>
			<div ref={ backdropRef } className={ styles.sheetBackdrop } aria-hidden="true" onClick={ onDismiss } />
			<div ref={ sheetRef } className={ styles.sheetSurface } data-expanded={ expanded } inert={ closing }>
				<button
					className           ={ styles.sheetHandle }
					type                ="button"
					aria-label          ={ t( expanded ? "collapse" : "expand" ) }
					aria-expanded       ={ expanded }
					aria-controls       ={ contentId }
					disabled            ={ closing }
					onPointerDown       ={ startDrag }
					onPointerMove       ={ moveDrag }
					onPointerUp         ={ ( event ) => finishDrag( event ) }
					onPointerCancel     ={ ( event ) => finishDrag( event, true ) }
					onLostPointerCapture={ ( event ) => finishDrag( event, true ) }
					onClick             ={ () => {
						if ( skipClickRef.current ) {
							skipClickRef.current = false;
							return;
						}
						settle( !expandedRef.current );
					} }
					onKeyDown           ={ ( event ) => {
						skipClickRef.current = false;
						if ( event.key === "ArrowUp" || event.key === "ArrowDown" ) {
							event.preventDefault();
							settle( event.key === "ArrowUp" );
						}
					} }
				>
					<span aria-hidden="true" />
				</button>
				<div ref={ contentRef } className={ styles.sheetContent }>
					{ children }
				</div>
			</div>
		</>
	);
}
