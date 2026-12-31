"use client";
import { useState } from "react";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";

export default function NumberSetting( {
	value,
	min,
	max,
	onCommit,
	describedBy,
}: {
	value: number;
	min: number;
	max: number;
	onCommit: ( value: number ) => void;
	describedBy?: string;
} ) {
	const [ draft, setDraft ] = useState<string | null>( null );
	useUnsavedEditor( draft !== null && draft !== String( value ) );
	return (
		<input
			type            ="number"
			min             ={ min }
			max             ={ max }
			step            ={ 1 }
			aria-describedby={ describedBy }
			value           ={ draft ?? value }
			onChange        ={ ( event ) => setDraft( event.target.value ) }
			onBlur          ={ ( event ) => {
				const number = Number( event.target.value );
				onCommit( Number.isFinite( number ) ? Math.min( max, Math.max( min, Math.round( number ) ) ) : value );
				setDraft( null );
			} }
			onKeyDown       ={ ( event ) => {
				if ( event.key === "Enter" ) {
					event.currentTarget.blur();
				}
			} }
		/>
	);
}
