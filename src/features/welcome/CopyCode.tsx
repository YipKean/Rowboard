"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import styles from "./welcome.module.css";

const ANSWER_MS = 1800;

/** Commands with a button that copies them, or selects them where the browser won't copy. */
export default function CopyCode( { code }: { code: string } ) {
	const t                     = useTranslations( "welcome.setup" );
	const codeRef               = useRef<HTMLPreElement>( null );
	const [ answer, setAnswer ] = useState<"copy" | "copied" | "selected">( "copy" );
	useEffect( () => {
		if ( answer === "copy" ) {
			return;
		}
		const timer = window.setTimeout( () => setAnswer( "copy" ), ANSWER_MS );
		return () => window.clearTimeout( timer );
	}, [ answer ] );

	async function copy() {
		try {
			await navigator.clipboard.writeText( code );
			setAnswer( "copied" );
		} catch {
			if ( codeRef.current ) {
				window.getSelection()?.selectAllChildren( codeRef.current );
			}
			setAnswer( "selected" );
		}
	}
	return (
		<div className={ styles.code }>
			<pre ref={ codeRef }>{ code }</pre>
			<button type="button" onClick={ () => void copy() }>
				{ t( answer ) }
			</button>
		</div>
	);
}
