"use client";

import { useState, type RefObject } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Button } from "@/components/ui/button/Button";
import TouchMenuButton from "@/components/dropdown/TouchMenuButton";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import menuStyles from "@/components/dropdown/dropdown.module.css";
import styles from "./dashboard.module.css";

const icons = {
	card: "M3 6h7v12H3Z M14 6h7v12h-7Z",
	chart: "M4 20h16 M7 20v-7 M12 20V5 M17 20V10",
	table: "M3 5h18v14H3Z M3 10h18 M10 10v9",
};

export type AddChoice = {
	icon: keyof typeof icons;
	label: string;
	disabled: boolean;
	// The Add button, not the menu row, is where focus returns after a dialog.
	onSelect: ( opener: HTMLButtonElement ) => void;
};

type Props = {
	label: string;
	disabled: boolean;
	choices: readonly AddChoice[];
	triggerRef: RefObject<HTMLButtonElement | null>;
};

export default function AddMenu( { label, disabled, choices, triggerRef }: Props ) {
	const [ open, setOpen ] = useState( false );

	function select( choice: AddChoice ) {
		if ( triggerRef.current ) {
			choice.onSelect( triggerRef.current );
		}
	}

	return (
		<Menu.Root open={ open } onOpenChange={ setOpen } modal={ false }>
			<Menu.Trigger asChild>
				<TouchMenuButton
					as       ={ Button }
					ref      ={ triggerRef }
					className={ styles.addButton }
					disabled ={ disabled }
					onTap    ={ () => setOpen( ( current ) => !current ) }
				>
					<ActionIcon action="add" />
					{ label }
				</TouchMenuButton>
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Content
					className       ={ `${ menuStyles.menu } ${ styles.addMenu }` }
					sideOffset      ={ 8 }
					align           ="end"
					collisionPadding={ 12 }
					inert           ={ !open }
				>
					{ choices.map( ( choice ) => (
						<Menu.Item
							key      ={ choice.label }
							className={ menuStyles.item }
							disabled ={ choice.disabled }
							onSelect ={ () => select( choice ) }
						>
							<span className={ styles.addChoice }>
								<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
									<path d={ icons[ choice.icon ] } />
								</svg>
								{ choice.label }
							</span>
						</Menu.Item>
					) ) }
				</Menu.Content>
			</Menu.Portal>
		</Menu.Root>
	);
}
