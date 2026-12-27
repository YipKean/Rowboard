import type { ReactNode } from "react";
import styles from "./messageFormats.module.css";

/** Two or more buttons of which one is on. */
export default function KindChoice<Value extends string>( {
	label,
	value,
	options,
	disabled,
	onChange,
}: {
	label: string;
	value: Value;
	options: readonly { value: Value; label: ReactNode }[];
	disabled?: boolean;
	onChange: ( value: Value ) => void;
} ) {
	return (
		<div className={ styles.choice } role="group" aria-label={ label }>
			{ options.map( ( option ) => (
				<button
					key         ={ option.value }
					type        ="button"
					disabled    ={ disabled }
					aria-pressed={ option.value === value }
					onClick     ={ () => onChange( option.value ) }
				>
					{ option.label }
				</button>
			) ) }
		</div>
	);
}
