import type { ComponentPropsWithRef } from "react";
import styles from "./button.module.css";

type ButtonProps = ComponentPropsWithRef<"button"> & {
	variant?: "primary" | "secondary" | "quiet" | "destructive" | "dangerConfirm";
	iconOnly?: boolean;
};

export function Button( {
	variant = "secondary",
	iconOnly = false,
	type = "button",
	className,
	...props
}: ButtonProps ) {
	return (
		<button
			{ ...props }
			data-ui-button=""
			type          ={ type }
			className     ={ [ styles.button, styles[ variant ], iconOnly && styles.iconOnly, className ]
				.filter( Boolean )
				.join( " " ) }
		/>
	);
}
