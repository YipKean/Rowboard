import { useEffect, useRef, useSyncExternalStore } from "react";

const LESS_MOTION = "(prefers-reduced-motion: reduce)";

function _watchPreference( onChange: () => void ) {
	const query = window.matchMedia( LESS_MOTION );
	query.addEventListener( "change", onChange );
	return () => query.removeEventListener( "change", onChange );
}

/** Whether this page may move. The server and the first render say no, so the finished page comes first. */
export function useMotionAllowed() {
	return useSyncExternalStore(
		_watchPreference,
		() => !window.matchMedia( LESS_MOTION ).matches,
		() => false
	);
}

/**
 * Plays once this part of the element is on screen. It is set back only after the whole section has left
 * the screen, so a small scroll at the edge never replays it. Returns a function that stops watching.
 */
export function watchReplay( element: Element, part: number, play: () => void, reset: () => void ) {
	let waiting = true;
	reset();
	const seen  = new IntersectionObserver(
		( entries ) => {
			const entry = entries.at( -1 );
			if ( waiting && entry?.isIntersecting && entry.intersectionRatio > part - 0.01 ) {
				waiting = false;
				play();
			}
		},
		{ threshold: part }
	);
	const left  = new IntersectionObserver(
		( entries ) => {
			if ( !waiting && !entries.at( -1 )?.isIntersecting ) {
				waiting = true;
				reset();
			}
		},
		{ rootMargin: "80px 0px" }
	);
	seen.observe( element );
	left.observe( element.closest( "section, header" ) ?? element );
	return () => {
		seen.disconnect();
		left.disconnect();
	};
}

/** Puts an element at its first moment without showing the way there. */
export function holdAtStart( element: Element, held: string, still: string ) {
	element.classList.add( still, held );
	// Reading a position makes the browser apply both classes before motion is allowed again.
	element.getBoundingClientRect();
	element.classList.remove( still );
}

/** An element that moves into place each time its section comes into view. */
export function useReveal<T extends Element>( part: number, held: string, still: string ) {
	const ref     = useRef<T>( null );
	const allowed = useMotionAllowed();
	useEffect( () => {
		const element = ref.current;
		if ( !allowed || !element ) {
			return;
		}
		const stop    = watchReplay(
			element,
			part,
			() => element.classList.remove( held ),
			() => holdAtStart( element, held, still )
		);
		return () => {
			stop();
			element.classList.remove( held );
		};
	}, [ allowed, part, held, still ] );
	return ref;
}
