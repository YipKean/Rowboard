"use client";

import {
	useId,
	useState,
	type ComponentPropsWithoutRef,
	type MouseEvent,
	type ReactNode,
	type SyntheticEvent,
} from "react";
import DisclosurePanel from "./DisclosurePanel";
import styles from "./disclosure.module.css";

export default function SettingsDisclosure( {
	id,
	title,
	hint,
	defaultOpen = false,
	className,
	children,
	onOpenChange,
	...detailsProps
}: Omit<ComponentPropsWithoutRef<"details">, "open" | "onToggle" | "title"> & {
	title: ReactNode;
	hint?: string;
	defaultOpen?: boolean;
	/** For content that is only worked out once someone looks. */
	onOpenChange?: ( open: boolean ) => void;
} ) {
	const generatedId       = useId();
	const baseId            = id ?? generatedId;
	const [ open, setOpen ] = useState( defaultOpen );

	// The native toggle event arrives a task after the click, leaving the panel inert in
	// between; switching here lets a keyword typed straight after opening land.
	function toggle( event: MouseEvent ) {
		event.preventDefault();
		setOpen( ( current ) => !current );
	}

	function follow( event: SyntheticEvent<HTMLDetailsElement> ) {
		setOpen( event.currentTarget.open );
		onOpenChange?.( event.currentTarget.open );
	}

	return (
		<details
			{ ...detailsProps }
			className={ className ? `${ styles.disclosure } ${ className }` : styles.disclosure }
			open     ={ open }
			data-open={ open }
			onToggle ={ follow }
		>
			<summary
				className    ={ styles.trigger }
				id           ={ `${ baseId }-trigger` }
				aria-controls={ `${ baseId }-panel` }
				onClick      ={ toggle }
			>
				<span className={ styles.label }>
					<span>{ title }</span>
					{ hint && <span className={ styles.hint }>{ hint }</span> }
				</span>
				<svg
					className  ={ styles.chevron }
					width      ="18"
					height     ="18"
					viewBox    ="0 0 18 18"
					fill       ="none"
					aria-hidden="true"
				>
					<path
						d             ="m4 7 5 5 5-5"
						stroke        ="currentColor"
						strokeWidth   ="1.8"
						strokeLinecap ="round"
						strokeLinejoin="round"
					/>
				</svg>
			</summary>
			<DisclosurePanel
				id             ={ `${ baseId }-panel` }
				role           ="region"
				aria-labelledby={ `${ baseId }-trigger` }
				open           ={ open }
			>
				{ children }
			</DisclosurePanel>
		</details>
	);
}
