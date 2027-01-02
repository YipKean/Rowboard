"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTourHighlight } from "./useTourHighlight";
import { arrangeStop, arrangeWay } from "./tourActions";
import { frontDialog, marked, pressesMark, readTourPage } from "./tourPage";
import { tourStop, type Stop, type TourPage, type TourStep } from "./tourPlan";
import styles from "./demoTour.module.css";

type Props = {
	steps: readonly TourStep[];
	screen: TourPage["screen"];
	/** Skips the greeting, for someone who chose the tour from the menu. */
	greeted: boolean;
	onShowFormats: () => void;
	onShowView: () => void;
	onEnd: () => void;
};

const HELLO: Stop = { id: "hello", mark: "", go: "begin" };

/** The text's own key: a stop that only changes its words is the same stop. */
const stopKey = ( stop: Stop | null, step: number ) =>
	stop && `${ step }:${ stop.id }:${ stop.values?.category ?? "" }`;

/**
 * The guided tour of a demo. It points at the dashboard's own controls and waits for the visitor to press
 * them. Nothing else can be pressed meanwhile, except Skip.
 */
export default function DemoTour( { steps, screen, greeted, onShowFormats, onShowView, onEnd }: Props ) {
	const t                   = useTranslations( "tour" );
	// -1 is the greeting.
	const [ step, setStep ]   = useState( greeted ? 0 : -1 );
	const [ stop, setStop ]   = useState<Stop | null>( greeted ? null : HELLO );
	const [ front, setFront ] = useState<HTMLElement | null>( null );
	const layerRef            = useRef<HTMLDivElement>( null );
	const barRef              = useRef<HTMLElement>( null );
	const goRef               = useRef<HTMLButtonElement>( null );
	const savedRef            = useRef( false );
	const seenRef             = useRef( false );
	const arrangingRef        = useRef( false );
	const last                = step === steps.length - 1;
	const key                 = stopKey( stop, step );

	// Presses made by the tour itself pass its own guard.
	const arrange = useCallback( ( work: () => void ) => {
		arrangingRef.current = true;
		try {
			work();
		} finally {
			arrangingRef.current = false;
		}
	}, [] );

	const look = useCallback( () => {
		setFront( frontDialog() ?? document.body );
		if ( step < 0 ) {
			return;
		}
		const page         = readTourPage( screen );
		if ( page.screen !== "formats" && steps[ step ] === "format" ) {
			if ( !savedRef.current ) {
				onShowFormats();
			} else if ( last ) {
				onEnd();
			} else {
				// Opening the view ends the first step without a button of the tour's.
				setStep( step + 1 );
			}
			return;
		}
		const next         = tourStop( steps[ step ], page, { last, seen: seenRef.current } );
		savedRef.current ||= next?.id === "saved";
		seenRef.current  ||= next?.id === "records";
		if ( !next ) {
			arrange( () => arrangeWay( steps[ step ], page ) );
			return;
		}
		setStop( ( current ) => ( stopKey( current, step ) === stopKey( next, step ) ? current : next ) );
	}, [ step, steps, screen, last, arrange, onShowFormats, onEnd ] );

	// The dashboard does not know the tour, so the tour watches what the dashboard shows.
	useEffect( () => {
		let frame     = requestAnimationFrame( look );
		const watcher = new MutationObserver( ( changes ) => {
			if ( changes.some( ( { target } ) => !layerRef.current?.contains( target ) ) ) {
				cancelAnimationFrame( frame );
				frame = requestAnimationFrame( look );
			}
		} );
		watcher.observe( document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			characterData: true,
		} );
		return () => {
			cancelAnimationFrame( frame );
			watcher.disconnect();
		};
	}, [ look ] );

	useEffect( () => {
		if ( stop && step >= 0 ) {
			arrange( () => arrangeStop( stop ) );
			( stop.go ? goRef.current : marked( stop ) )?.focus( { preventScroll: true } );
		}
		// A stop that reads the same after another look keeps the focus where the visitor put it.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ key, front, arrange ] );

	// The top layer puts the tour above an open dialog, inside which it has to be to stay pressable.
	useLayoutEffect( () => {
		const layer = layerRef.current;
		if ( layer?.isConnected && !layer.matches( ":popover-open" ) ) {
			layer.showPopover();
		}
	}, [ front ] );

	// Dialogs end above the bar (see modal.module.css).
	useLayoutEffect( () => {
		const root = document.documentElement;
		const size = () => root.style.setProperty( "--tour-bar", `${ barRef.current?.offsetHeight ?? 0 }px` );
		size();
		window.addEventListener( "resize", size );
		return () => {
			window.removeEventListener( "resize", size );
			root.style.removeProperty( "--tour-bar" );
		};
	}, [ front, key ] );

	const nudge = useTourHighlight( layerRef, barRef, step < 0 ? null : stop, key );

	useEffect( () => {
		const press  = ( event: MouseEvent ) => {
			const target = event.target instanceof Element ? event.target : null;
			if ( arrangingRef.current || !target || step < 0 || layerRef.current?.contains( target ) ) {
				return;
			}
			if ( stop && mayPress( stop, target ) ) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			nudge();
		};
		const escape = ( event: KeyboardEvent ) => {
			if ( event.key === "Escape" ) {
				event.preventDefault();
				event.stopPropagation();
				onEnd();
			}
		};
		window.addEventListener( "click", press, true );
		window.addEventListener( "keydown", escape, true );
		return () => {
			window.removeEventListener( "click", press, true );
			window.removeEventListener( "keydown", escape, true );
		};
	}, [ stop, step, nudge, onEnd ] );

	function go() {
		if ( last || stop?.go === "done" ) {
			frontDialog()?.querySelector<HTMLElement>( "[data-modal-close]" )?.click();
			onEnd();
			return;
		}
		if ( steps[ step ] === "format" ) {
			onShowView();
		}
		setStop( null );
		setStep( step + 1 );
	}

	if ( !front ) {
		return null;
	}
	const text = stop
		? t( `stops.${ stop.id }`, { sample: "", category: "", ...stop.values, count: steps.length } )
		: "";
	return createPortal(
		<div ref={ layerRef } className={ styles.layer } popover="manual">
			<div className={ styles.shade } data-tour-shade />
			<div className={ styles.ping } data-tour-ping />
			<div className={ styles.edge } data-tour-edge />
			<div className={ styles.ring } data-tour-ring />
			<section ref={ barRef } className={ styles.bar } aria-label={ t( "name" ) }>
				<p key={ key } className={ styles.text } aria-hidden="true">
					{ text }
				</p>
				<p className={ styles.spoken } aria-live="polite">
					{ step < 0 || !text ? text : t( "announce", { step: step + 1, count: steps.length, text } ) }
				</p>
				<div className={ styles.row }>
					<div className={ styles.progress } aria-hidden="true">
						{ steps.map( ( name, index ) => (
							<i key={ name } data-state={ progressState( index, step, !!stop?.go ) } />
						) ) }
						{ step >= 0 && <span>{ t( "progress", { step: step + 1, count: steps.length } ) }</span> }
					</div>
					<button type="button" onClick={ onEnd }>
						{ t( "skip" ) }
					</button>
					<button ref={ goRef } type="button" className={ styles.go } disabled={ !stop?.go } onClick={ go }>
						{ stop?.go ? t( stop.go ) : t( "yourTurn" ) }
					</button>
				</div>
			</section>
		</div>,
		front
	);
}

function progressState( index: number, step: number, finished: boolean ) {
	if ( index < step || ( index === step && finished ) ) {
		return "done";
	}
	return index === step ? "now" : undefined;
}

// What belongs to a stop besides the marked thing itself: typing another name, another bar, closing.
const ALSO: Partial<Record<Stop["id"], string>> = {
	create: "[data-modal] :is(input, label, summary, [data-tour-option], [data-modal-close])",
	rule: "[data-modal] :is(input, label, footer button, [data-modal-close])",
	bar: "[data-chart-key], [data-modal-close]",
	anyBar: "[data-chart-key], [data-modal-close]",
	records: "[data-chart-key], [data-chart-records] button, [data-modal-close]",
};

function mayPress( stop: Stop, target: Element ) {
	const also = ALSO[ stop.id ];
	return ( !stop.go && pressesMark( stop, target ) ) || ( !!also && target.closest( also ) !== null );
}
