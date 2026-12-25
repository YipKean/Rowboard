import type { ComponentProps } from "react";
import styles from "./disclosure.module.css";

export default function DisclosurePanel( {
	open,
	className,
	children,
	...panelProps
}: ComponentProps<"div"> & { open: boolean } ) {
	return (
		<div
			{ ...panelProps }
			className  ={ className ? `${ styles.panel } ${ className }` : styles.panel }
			data-open  ={ open }
			aria-hidden={ !open }
			inert      ={ !open }
		>
			<div className={ styles.panelInner }>{ children }</div>
		</div>
	);
}
