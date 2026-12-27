import { useEffect, useRef, useState } from "react";

/**
 * Saves a small form once at a time. A save that ends after its form was closed changes nothing on the
 * screen, because a newer form may be open in the same place.
 */
export function useFormSave() {
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ]   = useState( "" );
	const savingRef             = useRef( false );
	const openRef               = useRef( false );

	useEffect( () => {
		openRef.current = true;
		return () => {
			openRef.current = false;
		};
	}, [] );

	/** `work` returns what went wrong, in words, or null. */
	async function save( work: () => Promise<string | null>, onSaved: () => void ) {
		if ( savingRef.current ) {
			return;
		}
		savingRef.current = true;
		setSaving( true );
		setError( "" );
		try {
			const problem = await work();
			if ( !openRef.current ) {
				return;
			}
			if ( problem ) {
				setError( problem );
			} else {
				onSaved();
			}
		} finally {
			savingRef.current = false;
			setSaving( false );
		}
	}

	return { saving, error, setError, save };
}
