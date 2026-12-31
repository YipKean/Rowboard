"use client";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import toast from "./updateToast.module.css";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import type { LeftViewCopy, RestoreResult } from "./controllers/useWorkingCopies";
import { formatSavedAt } from "./OfflineViewDrafts";
import type { WorkingCopyRef } from "./persistence/viewWorkingCopy";
import styles from "./offlineViewDrafts.module.css";

type Result   = { kind: RestoreResult["kind"] | "discarded" | "removed"; name: string };
// `copy` is null for the question about the entries that cannot be read.
type Question = { copy: LeftViewCopy | null; opener: HTMLButtonElement };

/** Unsaved view changes that closed pages left in this browser. Nothing is applied until the user says so. */
export default function LeftViewEdits( {
	copies,
	unreadable,
	onRestore,
	onDiscard,
	onDiscardUnreadable,
}: {
	copies: LeftViewCopy[];
	unreadable: number;
	onRestore: ( copy: LeftViewCopy ) => RestoreResult;
	onDiscard: ( copy: WorkingCopyRef ) => void;
	onDiscardUnreadable: () => void;
} ) {
	const t                         = useTranslations( "dashboard.workspace.leftChanges" );
	const viewT                     = useTranslations( "dashboard.workspace" );
	const { zone }                  = useZone();
	const locale                    = useLocale();
	const headingId                 = useId();
	const resultRef                 = useRef<HTMLDivElement>( null );
	const [ question, setQuestion ] = useState<Question | null>( null );
	const [ result, setResult ]     = useState<Result | null>( null );
	const count                     = copies.length + unreadable;

	// The button that was used leaves with its entry, so the result takes the focus.
	useEffect( () => {
		if ( result ) {
			resultRef.current?.focus();
		}
		if ( result?.kind === "restored" ) {
			const timer = window.setTimeout( () => setResult( null ), 6000 );
			return () => window.clearTimeout( timer );
		}
	}, [ result ] );

	function nameOf( name: string ) {
		return name.trim() ? name : viewT( "untitledView" );
	}

	function restore( copy: LeftViewCopy ) {
		const restored = onRestore( copy );
		setResult( { kind: restored.kind, name: nameOf( restored.name ) } );
	}

	function confirm() {
		if ( !question ) {
			return;
		}
		setQuestion( null );
		if ( question.copy ) {
			onDiscard( question.copy );
			setResult( { kind: "discarded", name: nameOf( question.copy.view.name ) } );
			return;
		}
		onDiscardUnreadable();
		setResult( { kind: "removed", name: "" } );
	}

	return (
		<>
			<div
				role     ="status"
				ref      ={ result?.kind === "restored" ? resultRef : null }
				tabIndex ={ -1 }
				className={
					result?.kind === "restored" ? `${ toast.notice } ${ styles.restoredNotice }` : undefined
				}
			>
				{ result?.kind === "restored" && (
					<>
						<strong className={ toast.message }>
							{ t( "results.restored", { name: result.name } ) }
						</strong>
						<Button
							variant   ="quiet"
							iconOnly
							aria-label={ t( "dismiss" ) }
							onClick   ={ () => setResult( null ) }
						>
							<ActionIcon action="close" />
						</Button>
					</>
				) }
			</div>
			{ result && result.kind !== "restored" && (
				<div ref={ resultRef } tabIndex={ -1 } role="status" className={ styles.notice }>
					{ t( `results.${ result.kind }`, { name: result.name } ) }
				</div>
			) }
			{ count > 0 && (
				<section className={ `${ styles.drafts } ${ styles.left }` } aria-labelledby={ headingId }>
					<div className={ styles.draftsHeading }>
						<h2 id={ headingId }>{ t( "title" ) }</h2>
						<p>{ t( "detail" ) }</p>
					</div>
					<ul className={ styles.draftList }>
						{ copies.map( ( copy ) => (
							<li className={ styles.draft } key={ `${ copy.key }:${ copy.editId }` }>
								<div className={ styles.draftDetails }>
									<h3 className={ styles.leftName }>{ nameOf( copy.view.name ) }</h3>
									<p className={ styles.statusDetail }>
										<time dateTime={ copy.savedAt }>
											{ t( "leftAt", { time: formatSavedAt( copy.savedAt, locale, zone ) } ) }
										</time>
									</p>
									{ !copy.usable && (
										<p className={ styles.statusDetail }>{ t( "missingData" ) }</p>
									) }
								</div>
								<div className={ styles.actions }>
									{ copy.usable && (
										<Button type="button" onClick={ () => restore( copy ) }>
											{ t( "restore" ) }
										</Button>
									) }
									{ /* Alone, it keeps an outline so its edge lines up with the text on a phone. */ }
									<Button
										variant      ={ copy.usable ? "quiet" : "secondary" }
										type         ="button"
										aria-haspopup="dialog"
										onClick      ={ ( event ) =>
											setQuestion( { copy, opener: event.currentTarget } )
										}
									>
										{ t( "discard" ) }
									</Button>
								</div>
							</li>
						) ) }
						{ unreadable > 0 && (
							<li className={ styles.draft }>
								<p className={ styles.statusDetail }>
									{ t( "unreadable", { count: unreadable } ) }
								</p>
								<div className={ styles.actions }>
									<Button
										type         ="button"
										aria-haspopup="dialog"
										onClick      ={ ( event ) =>
											setQuestion( { copy: null, opener: event.currentTarget } )
										}
									>
										{ t( "remove" ) }
									</Button>
								</div>
							</li>
						) }
					</ul>
				</section>
			) }
			<ModalPresence>
				{ question && (
					<Modal
						title        ={ t( question.copy ? "discardTitle" : "removeTitle" ) }
						opener       ={ question.opener }
						fallbackFocus={ resultRef }
						onClose      ={ () => setQuestion( null ) }
						footer       ={
							<>
								<Button type="button" onClick={ () => setQuestion( null ) } data-modal-focus>
									{ t( "cancel" ) }
								</Button>
								<Button variant="dangerConfirm" type="button" onClick={ confirm }>
									{ t( question.copy ? "discardConfirm" : "removeConfirm" ) }
								</Button>
							</>
						}
					>
						<p>
							{ question.copy
								? t( "discardText", { name: nameOf( question.copy.view.name ) } )
								: t( "removeText" ) }
						</p>
					</Modal>
				) }
			</ModalPresence>
		</>
	);
}
