"use client";

import { useState, type CSSProperties, type MouseEventHandler, type ReactNode } from "react";
import ExpandingButton from "./ExpandingButton";

export default function ExpandingActionButton( {
	label,
	icon,
	expandedWidth,
	anchorEnd,
	disabled = false,
	preview,
	onPreviewChange,
	onClick,
}: {
	label: string;
	icon: ReactNode;
	expandedWidth: number;
	anchorEnd?: boolean;
	disabled?: boolean;
	preview?: boolean;
	onPreviewChange?: ( preview: boolean ) => void;
	onClick: MouseEventHandler<HTMLButtonElement>;
} ) {
	const [ localPreview, setLocalPreview ] = useState( false );
	const setPreview                        = onPreviewChange ?? setLocalPreview;

	return (
		<ExpandingButton
			label          ={ label }
			icon           ={ icon }
			data-anchor-end={ anchorEnd || undefined }
			style          ={ { "--expanded-width": `${ expandedWidth }px` } as CSSProperties }
			title          ={ label }
			expanded       ={ ( preview ?? localPreview ) && !disabled }
			disabled       ={ disabled }
			onPointerEnter ={ ( event ) => {
				if ( event.pointerType !== "touch" ) {
					setPreview( true );
				}
			} }
			onPointerLeave ={ () => setPreview( false ) }
			onFocus        ={ ( event ) => {
				if ( event.currentTarget.matches( ":focus-visible" ) ) {
					setPreview( true );
				}
			} }
			onBlur         ={ () => setPreview( false ) }
			onClick        ={ ( event ) => {
				setPreview( false );
				onClick( event );
			} }
		/>
	);
}
