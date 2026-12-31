"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import type { CopyResult, ViewConflict } from "./controllers/useViewWrites";
import styles from "./offlineViewDrafts.module.css";

type Result   = { kind: "copied" | "newer" | "removed"; name: string };
type Question = { id: string; opener: HTMLButtonElement };

/** Views that were not saved because another device or tab changed them. Each waits for the user's choice. */
export default function ViewConflicts( {
	conflicts,
	onKeepMine,
	onUseNewer,
}: {
	conflicts: ViewConflict[];
	onKeepMine: ( id: string ) => Promise<CopyResult>;
	onUseNewer: ( id: string ) => void;
} ) {
	const t                         = useTranslations( "dashboard.workspace.conflicts" );
	const viewT                     = useTranslations( "dashboard.workspace" );
	const headingId                 = useId();
	const nameId                    = useId();
	const resultRef                 = useRef<HTMLParagraphElement>( null );
	const [ question, setQuestion ] = useState<Question | null>( null );
	const [ result, setResult ]     = useState<Result | null>( null );
	const [ running, setRunning ]   = useState<string | null>( null );
	const [ failure, setFailure ]   = useState<{ id: string; error: string } | null>( null );
	const asked                     = conflicts.find( ( conflict ) => conflict.id === question?.id );

	// The button that was used leaves with its entry, so the result takes the focus.
	useEffect( () => {
		if ( result ) {
			resultRef.current?.focus();
		}
	}, [ result ] );

	function nameOf( name: string ) {
		return name.trim() ? name : viewT( "untitledView" );
	}

	async function keepMine( id: string ) {
		if ( running ) {
			return;
		}
		setRunning( id );
		setFailure( null );
		setResult( null );
		const outcome = await onKeepMine( id );
		setRunning( null );
		if ( "error" in outcome ) {
			setFailure( { id, error: outcome.error } );
			return;
		}
		setResult( { kind: "copied", name: nameOf( outcome.name ) } );
	}

	function takeNewer() {
		if ( !asked ) {
			return;
		}
		setQuestion( null );
		onUseNewer( asked.id );
		setResult( { kind: asked.reason === "deleted" ? "removed" : "newer", name: nameOf( asked.name ) } );
	}

	return (
		<>
			{ result && (
				<p ref={ resultRef } tabIndex={ -1 } role="status" className={ styles.notice }>
					{ t( `results.${ result.kind }`, { name: result.name } ) }
				</p>
			) }
			{ conflicts.length > 0 && (
				<section className={ `${ styles.drafts } ${ styles.left }` } aria-labelledby={ headingId }>
					<div className={ styles.draftsHeading }>
						<h2 id={ headingId }>{ t( "title" ) }</h2>
					</div>
					<ul className={ styles.draftList }>
						{ conflicts.map( ( { id, name, reason } ) => (
							<li className={ styles.draft } key={ id }>
								<div className={ styles.draftDetails }>
									<h3 id={ `${ nameId }-${ id }` } className={ styles.leftName }>
										{ nameOf( name ) }
									</h3>
									<p className={ styles.statusDetail }>{ t( reason ) }</p>
									{ failure?.id === id && (
										<p className={ styles.failure } role="alert">
											{ failure.error }
										</p>
									) }
								</div>
								<div className={ styles.actions }>
									<Button
										type            ="button"
										aria-describedby={ `${ nameId }-${ id }` }
										aria-busy       ={ running === id || undefined }
										aria-disabled   ={ !!running || undefined }
										onClick         ={ () => keepMine( id ) }
									>
										{ t( running === id ? "saving" : "keepMine" ) }
									</Button>
									<Button
										variant         ="quiet"
										type            ="button"
										aria-haspopup   ="dialog"
										aria-describedby={ `${ nameId }-${ id }` }
										disabled        ={ running === id }
										onClick         ={ ( event ) => setQuestion( { id, opener: event.currentTarget } ) }
									>
										{ t( "useNewer" ) }
									</Button>
								</div>
							</li>
						) ) }
					</ul>
				</section>
			) }
			<ModalPresence>
				{ question && asked && (
					<Modal
						title        ={ t( "confirmTitle" ) }
						opener       ={ question.opener }
						fallbackFocus={ resultRef }
						onClose      ={ () => setQuestion( null ) }
						footer       ={
							<>
								<Button type="button" onClick={ () => setQuestion( null ) } data-modal-focus>
									{ t( "cancel" ) }
								</Button>
								<Button variant="dangerConfirm" type="button" onClick={ takeNewer }>
									{ t( "useNewer" ) }
								</Button>
							</>
						}
					>
						<p>
							{ t( asked.reason === "deleted" ? "confirmDeleted" : "confirmChanged", {
								name: nameOf( asked.name ),
							} ) }
						</p>
					</Modal>
				) }
			</ModalPresence>
		</>
	);
}
