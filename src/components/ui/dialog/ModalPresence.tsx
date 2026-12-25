"use client";

import { createContext, Fragment, useCallback, useState, type ReactNode } from "react";

/** Set for the modal a ModalPresence holds, and null for modals opened from inside that modal. */
export const ModalPresenceContext = createContext<{ closing: boolean; onExited: () => void } | null>( null );

/**
 * Keeps a conditional modal mounted, as it last looked, until its closing motion ends:
 * `<ModalPresence>{ open && <SomeModal /> }</ModalPresence>`.
 */
export function ModalPresence( { children }: { children: ReactNode } ) {
	const open                = Boolean( children );
	const [ shown, setShown ] = useState( { open, content: children, opening: 0 } );
	if ( open ? !shown.open || shown.content !== children : shown.open ) {
		setShown( {
			open,
			content: open ? children : shown.content,
			// Opening again during the exit starts a fresh modal instead of reviving old drafts.
			opening: open && !shown.open ? shown.opening + 1 : shown.opening,
		} );
	}
	const onExited            = useCallback( () => {
		setShown( ( current ) => ( current.open ? current : { ...current, content: null } ) );
	}, [] );

	if ( !shown.content ) {
		return null;
	}
	return (
		<ModalPresenceContext value={ { closing: !open, onExited } }>
			<Fragment key={ shown.opening }>{ shown.content }</Fragment>
		</ModalPresenceContext>
	);
}
