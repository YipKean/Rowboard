"use client";

import { useTranslations } from "next-intl";
import * as Menu from "@radix-ui/react-dropdown-menu";
import Dropdown, { DropdownIndicator } from "./Dropdown";
import styles from "./dropdown.module.css";

export type SingleChoiceOption = { value: string; label: string; disabled?: boolean };

type Props = {
	label: string;
	value: string;
	options: readonly SingleChoiceOption[];
	onChange: ( value: string ) => void;
	placeholder?: string;
	disabled?: boolean;
	showLabel?: boolean;
	className?: string;
	focusOnDialogOpen?: boolean;
};

export default function SingleChoiceDropdown( {
	label,
	value,
	options,
	onChange,
	placeholder,
	disabled,
	showLabel,
	className,
	focusOnDialogOpen,
}: Props ) {
	const t              = useTranslations( "common.dropdown" );
	const selectedOption = options.find( ( option ) => option.value === value );
	const displayValue   =
		selectedOption?.label ?? placeholder ?? ( value || t( "chooseOption", { label: label.toLowerCase() } ) );

	return (
		<Dropdown
			label            ={ label }
			displayValue     ={ displayValue }
			disabled         ={ disabled }
			showLabel        ={ showLabel }
			className        ={ className }
			focusOnDialogOpen={ focusOnDialogOpen }
		>
			{ options.length > 0 ? (
				<Menu.RadioGroup
					value        ={ value }
					onValueChange={ ( next ) => {
						if ( next !== value ) {
							onChange( next );
						}
					} }
				>
					{ options.map( ( option ) => (
						<Menu.RadioItem
							className={ styles.item }
							key      ={ option.value }
							value    ={ option.value }
							disabled ={ option.disabled }
						>
							<span className={ styles.itemLabel }>{ option.label }</span>
							<DropdownIndicator />
						</Menu.RadioItem>
					) ) }
				</Menu.RadioGroup>
			) : (
				<div className={ styles.empty } role="status">
					{ t( "noOptionsAvailable" ) }
				</div>
			) }
		</Dropdown>
	);
}
