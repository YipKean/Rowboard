"use client";

import { Fragment, useCallback, useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import * as Menu from "@radix-ui/react-dropdown-menu";
import TouchMenuButton from "./TouchMenuButton";
import styles from "./dropdown.module.css";

type Props = {
	label: string;
	displayValue: string;
	/** A function gets a way to close the popup, and starts afresh each time it opens. */
	children: ReactNode | ( ( close: () => void ) => ReactNode );
	className?: string;
	disabled?: boolean;
	showLabel?: boolean;
	focusOnDialogOpen?: boolean;
	/** The popup holds a search box and a list, which a menu may not contain. */
	searchable?: boolean;
};

export function CheckMark() {
	return (
		<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
			<path
				d             ="m4 9 3 3 7-7"
				fill          ="none"
				stroke        ="currentColor"
				strokeWidth   ="1.8"
				strokeLinecap ="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

export function DropdownIndicator() {
	return (
		<Menu.ItemIndicator className={ styles.indicator }>
			<CheckMark />
		</Menu.ItemIndicator>
	);
}

export default function Dropdown( {
	label,
	displayValue,
	children,
	className,
	disabled,
	showLabel = true,
	focusOnDialogOpen,
	searchable,
}: Props ) {
	const t                     = useTranslations( "common.dropdown" );
	const labelId               = useId();
	const valueId               = useId();
	const [ open, setOpen ]     = useState( false );
	const [ opened, setOpened ] = useState( 0 );
	const close                 = useCallback( () => setOpen( false ), [] );
	const [ target, setTarget ] = useState<HTMLElement>();
	const triggerRef            = useCallback( ( node: HTMLButtonElement | null ) => {
		if ( node ) {
			setTarget( node.closest( "dialog" ) ?? node.ownerDocument.body );
		}
	}, [] );

	function changeOpen( next: boolean ) {
		setOpen( next );
		if ( next ) {
			setOpened( opened + 1 );
		}
	}

	return (
		<div className={ className ? `${ styles.field } ${ className }` : styles.field }>
			{ showLabel && (
				<span id={ labelId } className={ styles.label }>
					{ label }
				</span>
			) }
			<Menu.Root open={ open } onOpenChange={ changeOpen }>
				<Menu.Trigger asChild>
					<TouchMenuButton
						onTap           ={ () => changeOpen( !open ) }
						ref             ={ triggerRef }
						className       ={ styles.trigger }
						aria-label      ={ showLabel ? t( "triggerWithValue", { label, value: displayValue } ) : label }
						aria-describedby={ showLabel ? undefined : valueId }
						aria-haspopup   ={ searchable ? "dialog" : "menu" }
						title           ={ displayValue }
						disabled        ={ disabled }
						data-modal-focus={ focusOnDialogOpen || undefined }
					>
						<span className={ styles.triggerValue } id={ valueId }>
							{ displayValue }
						</span>
						<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
							<path
								d             ="m4 6 4 4 4-4"
								fill          ="none"
								stroke        ="currentColor"
								strokeWidth   ="1.7"
								strokeLinecap ="round"
								strokeLinejoin="round"
							/>
						</svg>
					</TouchMenuButton>
				</Menu.Trigger>
				<Menu.Portal container={ target }>
					<Menu.Content
						className       ={ searchable ? `${ styles.menu } ${ styles.searchableMenu }` : styles.menu }
						role            ={ searchable ? "dialog" : "menu" }
						aria-orientation={ searchable ? undefined : "vertical" }
						sideOffset      ={ 8 }
						align           ="start"
						collisionPadding={ 12 }
						aria-labelledby ={ showLabel ? labelId : undefined }
						aria-label      ={ showLabel ? undefined : label }
						inert           ={ !open }
					>
						{ typeof children === "function" ? (
							<Fragment key={ opened }>{ children( close ) }</Fragment>
						) : (
							children
						) }
					</Menu.Content>
				</Menu.Portal>
			</Menu.Root>
		</div>
	);
}
