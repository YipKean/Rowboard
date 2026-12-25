"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { afterMotion } from "../motion/afterMotion";
import DisclosurePanel from "./DisclosurePanel";

/** A disclosure panel whose content exists only while open, and stays as it was while closing. */
export default function RetainedPanel( {
	open,
	children,
	...panelProps
}: Omit<ComponentProps<typeof DisclosurePanel>, "ref"> ) {
	const panelRef            = useRef<HTMLDivElement>( null );
	const [ shown, setShown ] = useState<ReactNode>( open ? children : null );
	if ( open && shown !== children ) {
		setShown( children );
	}
	useEffect( () => {
		if ( !open ) {
			return afterMotion( panelRef.current, () => setShown( null ) );
		}
	}, [ open ] );
	return (
		<DisclosurePanel { ...panelProps } ref={ panelRef } open={ open }>
			{ shown }
		</DisclosurePanel>
	);
}
