"use client";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import { isRefusedEditsProblem, type RefusedEdits } from "../controllers/useRefusedEdits";
import styles from "../../offlineViewDrafts.module.css";

// `id` is null for the edits still in use here.
type Question = {
	action: "restore" | "discard";
	id: string | null;
	opener: HTMLButtonElement;
	expected?: string | null;
};

// Never "0 MB": small edits can be refused too, when they are not valid.
function _megabytes( bytes: number ) {
	return Math.max( 1, Math.round( bytes / 100_000 ) ) / 10;
}

/** Review edits the server refused, with a way to keep, bring back or drop each. Nothing when there are none. */
export default function RefusedReviewEdits( { edits }: { edits: RefusedEdits } ) {
	const t                         = useTranslations( "review.refused" );
	const { zone }                  = useZone();
	const locale                    = useLocale();
	const headingId                 = useId();
	const resultRef                 = useRef<HTMLParagraphElement>( null );
	const [ question, setQuestion ] = useState<Question | null>( null );
	const items                     = [
		...( edits.currentBytes === null ? [] : [ { id: null, bytes: edits.currentBytes, savedAt: "" } ] ),
		...edits.copies,
	];

	// An action removes the button that started it, so its result takes the focus nothing else has.
	useEffect( () => {
		if ( edits.result && ( !document.activeElement || document.activeElement === document.body ) ) {
			resultRef.current?.focus();
		}
	}, [ edits.result ] );

	function close() {
		setQuestion( null );
	}

	function confirm() {
		if ( !question ) {
			return;
		}
		close();
		if ( question.action === "restore" && question.id !== null ) {
			void edits.restore( question.id );
		} else {
			void edits.discard( question.id, question.expected ?? null );
		}
	}

	function askToDiscard( id: string | null, opener: HTMLButtonElement ) {
		setQuestion( {
			action: "discard",
			id,
			opener,
			expected: id === null ? edits.readDisplayedCopy() : null,
		} );
	}

	function savedAt( value: string ) {
		return new Intl.DateTimeFormat( locale, {
			timeZone: zone,
			dateStyle: "medium",
			timeStyle: "short",
		} ).format( new Date( value ) );
	}

	const result = edits.result && (
		<p
			ref      ={ resultRef }
			tabIndex ={ -1 }
			role     ={ isRefusedEditsProblem( edits.result ) ? "alert" : "status" }
			className={ styles.notice }
		>
			{ t( `results.${ edits.result }` ) }
		</p>
	);
	if ( !items.length ) {
		return result;
	}
	return (
		<section className={ styles.drafts } aria-labelledby={ headingId }>
			<div className={ styles.draftsHeading }>
				<h2 id={ headingId }>{ t( "title" ) }</h2>
			</div>
			{ result }
			<ul className={ styles.draftList }>
				{ items.map( ( { id, bytes, savedAt: time } ) => (
					<li className={ styles.draft } key={ id ?? "current" }>
						<div className={ styles.draftDetails }>
							<div className={ styles.draftNameRow }>
								<h3>{ t( id === null ? "current" : "copy", { size: _megabytes( bytes ) } ) }</h3>
								{ time && <time dateTime={ time }>{ t( "savedAt", { time: savedAt( time ) } ) }</time> }
							</div>
							<p className={ styles.statusDetail }>
								{ t( id === null ? "currentDetail" : "copyDetail" ) }
							</p>
						</div>
						<div className={ styles.actions }>
							<Button type="button" onClick={ () => edits.download( id ) }>
								{ t( "download" ) }
							</Button>
							{ id !== null && (
								<Button
									type         ="button"
									aria-haspopup="dialog"
									disabled     ={ edits.busy }
									onClick      ={ ( event ) =>
										setQuestion( { action: "restore", id, opener: event.currentTarget } )
									}
								>
									{ t( "restore" ) }
								</Button>
							) }
							<Button
								type         ="button"
								aria-haspopup="dialog"
								disabled     ={ edits.busy }
								onClick      ={ ( event ) => askToDiscard( id, event.currentTarget ) }
							>
								{ t( "discard" ) }
							</Button>
						</div>
					</li>
				) ) }
			</ul>
			<ModalPresence>
				{ question && (
					<Modal
						title        ={ t( `${ question.action }Title` ) }
						opener       ={ question.opener }
						fallbackFocus={ resultRef }
						onClose      ={ close }
						footer       ={
							<>
								<Button type="button" onClick={ close } data-modal-focus>
									{ t( "cancel" ) }
								</Button>
								<Button
									variant={ question.action === "discard" ? "dangerConfirm" : "primary" }
									type   ="button"
									onClick={ confirm }
								>
									{ t( `${ question.action }Confirm` ) }
								</Button>
							</>
						}
					>
						<p>{ t( `${ question.action }Text` ) }</p>
					</Modal>
				) }
			</ModalPresence>
		</section>
	);
}
