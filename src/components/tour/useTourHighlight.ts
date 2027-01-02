import { useCallback, useEffect, useRef, type RefObject } from "react";
import { between, ringPath, shadePath, spotOf, travelMs, type Spot } from "./highlight";
import { frontDialog, marked } from "./tourPage";
import type { Stop } from "./tourPlan";

const calm = () => window.matchMedia( "(prefers-reduced-motion: reduce)" ).matches;

/** Keeps the ring on the marked thing, also while the page scrolls or a dialog slides in. */
export function useTourHighlight(
	layerRef: RefObject<HTMLDivElement | null>,
	barRef: RefObject<HTMLElement | null>,
	stop: Stop | null,
	key: string | null
) {
	const spotRef = useRef<Spot | null>( null );
	const nudge   = useCallback( () => {
		const ping                 = layerRef.current?.querySelector<HTMLElement>( "[data-tour-ping]" );
		const spot                 = spotRef.current;
		if ( !ping || !spot || calm() ) {
			return;
		}
		ping.style.clipPath        = ringPath( spot );
		ping.style.transformOrigin = `${ spot.x + spot.w / 2 }px ${ spot.y + spot.h / 2 }px`;
		const wide                 = `scale(${ 1 + 28 / Math.max( 1, spot.w ) }, ${ 1 + 28 / Math.max( 1, spot.h ) })`;
		ping.getAnimations().forEach( ( animation ) => animation.cancel() );
		ping.animate(
			[
				{ transform: "none", opacity: 0.9 },
				{ transform: wide, opacity: 0 },
			],
			{ duration: 980, easing: "cubic-bezier(.23,1,.32,1)" }
		);
	}, [ layerRef ] );

	useEffect( () => {
		const layer = layerRef.current;
		if ( !layer ) {
			return;
		}
		const part  = ( name: string ) => layer.querySelector<HTMLElement>( `[data-tour-${ name }]` );
		const from  = spotRef.current;
		let began   = 0;
		let settled = false;
		let frame   = 0;
		const draw  = ( now: number ) => {
			frame                           = requestAnimationFrame( draw );
			const target                    = stop && marked( stop );
			layer.toggleAttribute( "data-on", !!target );
			if ( !target ) {
				return;
			}
			if ( !began ) {
				began = now;
				_bringIntoView( target, barRef.current?.offsetHeight ?? 0 );
			}
			const to                        = spotOf( target, window.innerWidth );
			const travel                    = from && !calm() ? travelMs( from, to ) : 0;
			const progress                  = travel ? ( now - began ) / travel : 1;
			const spot                      = from && progress < 1 ? between( from, to, progress ) : to;
			spotRef.current                 = spot;
			// A dialog has its own dark page behind it.
			part( "shade" )!.style.clipPath = frontDialog() ? "inset(100%)" : shadePath( spot );
			part( "ring" )!.style.clipPath  = ringPath( spot );
			part( "edge" )!.style.clipPath  = ringPath( spot, 3, 4 );
			if ( progress >= 1 && !settled ) {
				settled = true;
				if ( !stop.go ) {
					nudge();
				}
			}
		};
		frame       = requestAnimationFrame( draw );
		return () => cancelAnimationFrame( frame );
		// The key stands for the stop: the same words on the same thing do not travel again.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ key, layerRef, barRef, nudge ] );

	return nudge;
}

function _bringIntoView( target: Element, bar: number ) {
	const { top, bottom } = target.getBoundingClientRect();
	if ( top >= 72 && bottom <= window.innerHeight - bar - 16 ) {
		return;
	}
	target.scrollIntoView( { block: "center", behavior: calm() ? "auto" : "smooth" } );
}
