"use client";

import ActionIcon from "@/components/ui/icons/ActionIcon";
import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import type { DatasetRecord } from "@/lib/datasets/contracts";
import RecordDetails from "./RecordDetails";
import styles from "./prototype.module.css";

export default function RecordDetailsDialog( {
	record,
	opener,
	onClose,
}: {
	record: DatasetRecord;
	opener: HTMLButtonElement | null;
	onClose: () => void;
} ) {
	const t             = useTranslations( "prototypes.dailyReview" );
	const dialogRef     = useRef<HTMLDialogElement>( null );
	const titleRef      = useRef<HTMLHeadingElement>( null );
	const backdropPress = useRef( false );

	useEffect( () => {
		const dialog                 = dialogRef.current;
		if ( !dialog ) {
			return;
		}
		const previousOverflow       = document.body.style.overflow;
		const previousPadding        = document.body.style.paddingRight;
		const scrollbarWidth         = window.innerWidth - document.documentElement.clientWidth;
		if ( scrollbarWidth > 0 ) {
			const padding                    = parseFloat( getComputedStyle( document.body ).paddingRight ) || 0;
			document.body.style.paddingRight = `${ padding + scrollbarWidth }px`;
		}
		document.body.style.overflow = "hidden";
		dialog.showModal();
		titleRef.current?.focus( { preventScroll: true } );
		return () => {
			dialog.close();
			document.body.style.overflow     = previousOverflow;
			document.body.style.paddingRight = previousPadding;
			if ( opener?.isConnected ) {
				opener.focus( { preventScroll: true } );
			}
		};
	}, [ opener ] );

	return (
		<dialog
			ref            ={ dialogRef }
			id             ="record-details-dialog"
			className      ={ styles.detailDialog }
			aria-labelledby="record-details-title"
			onCancel       ={ ( event ) => {
				event.preventDefault();
				onClose();
			} }
			onPointerDown  ={ ( event ) => {
				backdropPress.current = event.target === event.currentTarget;
			} }
			onClick        ={ ( event ) => {
				if ( backdropPress.current && event.target === event.currentTarget ) {
					const bounds = event.currentTarget.getBoundingClientRect();
					if (
						event.clientX < bounds.left ||
						event.clientX > bounds.right ||
						event.clientY < bounds.top ||
						event.clientY > bounds.bottom
					) {
						onClose();
					}
				}
			} }
		>
			<header className={ styles.detailDialogHeader }>
				<h2 id="record-details-title" ref={ titleRef } tabIndex={ -1 }>
					{ String( record.name ) }
				</h2>
				<Button iconOnly type="button" onClick={ onClose } aria-label={ t( "closeDetails" ) }>
					<ActionIcon action="close" />
				</Button>
			</header>
			<div
				className ={ styles.detailDialogBody }
				tabIndex  ={ 0 }
				role      ="region"
				aria-label={ t( "recordDetails" ) }
			>
				<RecordDetails record={ record } showTitle={ false } />
			</div>
		</dialog>
	);
}
