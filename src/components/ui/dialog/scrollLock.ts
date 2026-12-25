let locks         = 0;
let restoreScroll = () => {};

/** Dialogs can overlap while one closes, so only the last to go gives the page its scroll back. */
export function lockPageScroll() {
	if ( locks === 0 ) {
		const { overflow, paddingRight } = document.body.style;
		const scrollbarWidth             = window.innerWidth - document.documentElement.clientWidth;
		if ( scrollbarWidth > 0 ) {
			const padding                    = parseFloat( getComputedStyle( document.body ).paddingRight ) || 0;
			document.body.style.paddingRight = `${ padding + scrollbarWidth }px`;
		}
		document.body.style.overflow     = "hidden";
		restoreScroll                    = () => {
			document.body.style.overflow     = overflow;
			document.body.style.paddingRight = paddingRight;
		};
	}
	locks += 1;
	return () => {
		locks -= 1;
		if ( locks === 0 ) {
			restoreScroll();
		}
	};
}
