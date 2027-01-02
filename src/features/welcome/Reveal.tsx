"use client";
import { useReveal } from "./motion";
import styles from "./welcome.module.css";

/** A list item whose picture moves into place each time its section comes into view. */
export function RevealItem( { children }: { children: React.ReactNode } ) {
	const ref = useReveal<HTMLLIElement>( 0.6, styles.held, styles.still );
	return <li ref={ ref }>{ children }</li>;
}

/** The same for a block, such as one of the cards about where data is kept. */
export function RevealBlock( { children }: { children: React.ReactNode } ) {
	const ref = useReveal<HTMLDivElement>( 0.6, styles.held, styles.still );
	return <div ref={ ref }>{ children }</div>;
}
