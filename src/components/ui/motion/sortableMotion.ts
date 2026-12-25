"use client";

import { useEffect, useState } from "react";

export const sortableTransition = { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" };

export function useReducedMotion() {
	const [ reducedMotion, setReducedMotion ] = useState( false );

	useEffect( () => {
		const media  = window.matchMedia( "(prefers-reduced-motion: reduce)" );
		const update = () => setReducedMotion( media.matches );
		update();
		media.addEventListener( "change", update );
		return () => media.removeEventListener( "change", update );
	}, [] );

	return reducedMotion;
}
