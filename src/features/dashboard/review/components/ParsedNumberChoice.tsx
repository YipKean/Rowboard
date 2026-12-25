"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import type { ParsedNumber } from "@/lib/review/numberParser";
import type { DashboardReview, ReviewField } from "../../useDashboardReview";
import { numberPosition, type ReviewResolution } from "../model/reviewState";
import styles from "../../dashboardReviewCell.module.css";

type Props = {
	field: ReviewField;
	recordId: string;
	recordLabel: string;
	resolution: ReviewResolution & { numbers: ParsedNumber[] };
	review: DashboardReview;
};

// Lets the user pick which parsed number a record uses when its source text
// holds more than one. The first found stays automatic; any other is saved
// as a confirmed value for this record.
export default function ParsedNumberChoice( props: Props ) {
	const { field, recordId, recordLabel, resolution, review } = props;
	const t                                                    = useTranslations( "review.cell" );
	const [ opener, setOpener ]                                = useState<HTMLElement | null>( null );
	const count                                                = resolution.numbers.length;
	const position                                             = numberPosition( resolution );

	function pick( index: number ) {
		if ( index === 0 ) {
			review.reset( field, recordId );
		} else {
			review.confirm( field, recordId, resolution.numbers[ index ].value );
		}
		setOpener( null );
	}

	return (
		<>
			<button
				type         ="button"
				className    ={ styles.numberChoice }
				aria-haspopup="dialog"
				onClick      ={ ( event ) => setOpener( event.currentTarget ) }
			>
				{ position ? t( "numberPosition", { position, count } ) : t( "numbersFound", { count } ) }
				<span className={ styles.visuallyHidden }>
					{ t( "chooseNumberFor", { field: field.label, record: recordLabel } ) }
				</span>
				<svg viewBox="0 0 18 18" aria-hidden="true">
					<path d="m4 7 5 5 5-5" />
				</svg>
			</button>
			<ModalPresence>
				{ opener && (
					<NumberDialog
						{ ...props }
						opener  ={ opener }
						position={ position }
						onPick  ={ pick }
						onClose ={ () => setOpener( null ) }
					/>
				) }
			</ModalPresence>
		</>
	);
}

function NumberDialog( {
	field,
	recordLabel,
	resolution,
	opener,
	position,
	onPick,
	onClose,
}: Props & { opener: HTMLElement; position: number; onPick: ( index: number ) => void; onClose: () => void } ) {
	const t = useTranslations( "review.cell" );
	return (
		<Modal
			title    ={ t( "chooseField", { field: field.label } ) }
			opener   ={ opener }
			onClose  ={ onClose }
			className={ styles.numberDialog }
		>
			<p className={ styles.smartLookupIntro }>{ t( "numbersIntro", { record: recordLabel } ) }</p>
			<div
				className ={ styles.numberOptions }
				role      ="group"
				aria-label={ t( "numberOptions", { field: field.label } ) }
			>
				{ resolution.numbers.map( ( number, index ) => (
					<button
						key             ={ index }
						type            ="button"
						aria-pressed    ={ index + 1 === position }
						data-modal-focus={ index + 1 === position || undefined }
						onClick         ={ () => onPick( index ) }
					>
						<span className={ styles.numberValue }>
							<strong>{ number.text }</strong>
							{ index === 0 && <small>{ t( "firstFound" ) }</small> }
						</span>
						<span className={ styles.numberContext }>
							{ number.before }
							<mark>{ number.text }</mark>
							{ number.after }
						</span>
					</button>
				) ) }
			</div>
		</Modal>
	);
}
