import type { ComponentPropsWithoutRef, ReactNode } from "react";
import styles from "./expandingButton.module.css";

export default function ExpandingButton( {
	icon,
	label,
	expanded,
	className,
	...buttonProps
}: ComponentPropsWithoutRef<"button"> & { icon: ReactNode; label: string; expanded: boolean } ) {
	return (
		<button
			type         ="button"
			aria-label   ={ label }
			{ ...buttonProps }
			className    ={ className ? `${ styles.button } ${ className }` : styles.button }
			data-expanding-button
			data-expanded={ expanded }
		>
			{ icon }
			<span aria-hidden="true">{ label }</span>
		</button>
	);
}
