const MOTION_LIMIT_MS = 600;

/**
 * Calls `done` once the element's own transitions settle, and returns a cancel function. The
 * limit covers a page that is not drawing frames, where a transition never finishes.
 */
export function afterMotion( element: Element | null, done: () => void ) {
	let waiting      = true;
	const finish     = () => {
		if ( waiting ) {
			waiting = false;
			done();
		}
	};
	const limit      = window.setTimeout( finish, MOTION_LIMIT_MS );
	const animations = element?.getAnimations() ?? [];
	void Promise.allSettled( animations.map( ( animation ) => animation.finished ) ).then( finish );
	return () => {
		waiting = false;
		window.clearTimeout( limit );
	};
}
