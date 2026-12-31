"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import type { SourceConnections } from "@/lib/datasets/contracts";
import SettingsSection from "./SettingsSection";
import styles from "./dashboard.module.css";

type Source = SourceConnections["sources"][number];

/** The live sources this browser connects by itself, each with a way to stop that. */
export default function RememberedSources( { connections }: { connections: SourceConnections } ) {
	const t                       = useTranslations( "dashboard.workspace" );
	const headingRef              = useRef<HTMLHeadingElement>( null );
	const [ pending, setPending ] = useState( false );
	const [ outcome, setOutcome ] = useState<{ source: string; forgotten: boolean } | null>( null );
	const remembered              = connections.remembered;
	const sources                 = connections.sources.filter( ( source ) => remembered?.sourceIds.has( source.id ) );

	async function forget( source: Source ) {
		if ( !remembered || pending ) {
			return;
		}
		setPending( true );
		setOutcome( null );
		const forgotten = await remembered.forget( source.id );
		setPending( false );
		setOutcome( { source: source.label, forgotten } );
		if ( forgotten ) {
			// The button that was pressed leaves with its row.
			headingRef.current?.focus();
		}
	}

	if ( sources.length === 0 && !outcome ) {
		return null;
	}
	return (
		<SettingsSection
			title      ={ t( "rememberedSources" ) }
			description={ sources.length > 0 ? t( "rememberedSourcesHint" ) : undefined }
			headingRef ={ headingRef }
		>
			{ sources.length > 0 && (
				<ul className={ styles.rememberedSources }>
					{ sources.map( ( source ) => (
						<li key={ source.id }>
							<span>{ source.label }</span>
							<Button
								variant      ="destructive"
								type         ="button"
								aria-disabled={ pending }
								aria-label   ={ t( "forgetTokenFor", { source: source.label } ) }
								onClick      ={ () => forget( source ) }
							>
								{ t( "forgetToken" ) }
							</Button>
						</li>
					) ) }
				</ul>
			) }
			{ outcome?.forgotten && (
				<p className={ styles.saveState } role="status">
					{ t( "tokenForgotten", { source: outcome.source } ) }
				</p>
			) }
			{ outcome && !outcome.forgotten && (
				<p className={ styles.tableError } role="alert">
					{ t( "forgetTokenFailed", { source: outcome.source } ) }
				</p>
			) }
		</SettingsSection>
	);
}
