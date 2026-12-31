"use client";

import { Button } from "@/components/ui/button/Button";
import { useContext, useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";
import ActionIcon from "../icons/ActionIcon";
import { afterMotion } from "../motion/afterMotion";
import { ModalPresenceContext } from "./ModalPresence";
import { lockPageScroll } from "./scrollLock";
import styles from "./modal.module.css";

export function Modal( {
	title,
	opener,
	fallbackFocus,
	onClose,
	back,
	footer,
	children,
	className,
	id,
	open = true,
	closing = false,
	heading,
	closeIcon,
}: {
	title: string;
	opener: HTMLElement | null;
	// Focused after closing when the opener is gone or disabled and focus went nowhere else.
	fallbackFocus?: RefObject<HTMLElement | null>;
	onClose: () => void;
	back?: { label: string; onClick: () => void };
	footer?: ReactNode;
	children: ReactNode;
	className?: string;
	id?: string;
	open?: boolean;
	closing?: boolean;
	heading?: ReactNode;
	closeIcon?: ReactNode;
} ) {
	const t         = useTranslations( "common.dialog" );
	const dialogRef = useRef<HTMLDialogElement>( null );
	const titleId   = useId();
	const titleRef  = useRef<HTMLHeadingElement>( null );
	const presence  = useContext( ModalPresenceContext );
	const onExited  = presence?.onExited;
	const exiting   = presence?.closing ?? false;

	useEffect( () => {
		const dialog           = dialogRef.current;
		if ( !dialog || !open ) {
			return;
		}
		const unlockPageScroll = lockPageScroll();
		dialog.showModal();
		dialog.querySelector<HTMLElement>( "[data-modal-focus]" )?.focus( { preventScroll: true } );
		if ( !dialog.querySelector( "[data-modal-focus]" ) ) {
			titleRef.current?.focus( { preventScroll: true } );
		}
		return () => {
			dialog.close();
			unlockPageScroll();
			if ( opener?.isConnected && !opener.matches( ":disabled" ) ) {
				opener.focus( { preventScroll: true } );
			} else if ( document.activeElement === document.body ) {
				fallbackFocus?.current?.focus();
			}
		};
	}, [ open, opener, fallbackFocus ] );

	useEffect( () => {
		if ( exiting && onExited ) {
			return afterMotion( dialogRef.current, onExited );
		}
	}, [ exiting, onExited ] );

	return (
		<ModalPresenceContext value={ null }>
			<dialog
				ref            ={ dialogRef }
				id             ={ id }
				data-modal
				data-closing   ={ closing || exiting || undefined }
				aria-hidden    ={ exiting || undefined }
				inert          ={ exiting }
				className      ={ `${ styles.modal } ${ className ?? "" }` }
				aria-labelledby={ titleId }
				onCancel       ={ ( event ) => {
					event.preventDefault();
					if ( !exiting ) {
						onClose();
					}
				} }
			>
				<header className={ styles.modalHeader }>
					{ back && (
						<Button
							iconOnly
							type      ="button"
							data-modal-back
							aria-label={ back.label }
							title     ={ back.label }
							onClick   ={ back.onClick }
						>
							<ActionIcon action="back" />
						</Button>
					) }
					<h2 id={ titleId } ref={ titleRef } tabIndex={ -1 } aria-label={ heading ? title : undefined }>
						{ heading ?? title }
					</h2>
					<Button
						iconOnly
						type      ="button"
						data-modal-close
						onClick   ={ onClose }
						aria-label={ t( "close", { title: title.toLowerCase() } ) }
					>
						{ closeIcon ?? <ActionIcon action="close" /> }
					</Button>
				</header>
				<div className={ styles.modalBody } data-modal-body>
					{ children }
				</div>
				{ footer && <footer className={ styles.modalFooter }>{ footer }</footer> }
			</dialog>
		</ModalPresenceContext>
	);
}
