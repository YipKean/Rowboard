"use client";

import { useFormatter, useTranslations } from "next-intl";
import * as Menu from "@radix-ui/react-dropdown-menu";
import Dropdown, { DropdownIndicator } from "./Dropdown";
import dropdownStyles from "./dropdown.module.css";
import styles from "./choiceDropdown.module.css";

type Props = {
	label: string;
	placeholder: string;
	options: string[];
	values: string[];
	multiple: boolean;
	onChange: ( values: string[] ) => void;
};

export default function ChoiceDropdown( { label, placeholder, options, values, multiple, onChange }: Props ) {
	const formatter    = useFormatter();
	const t            = useTranslations( "common.dropdown" );
	const displayValue = values.length
		? formatter.list( values, { style: "long", type: "unit" } )
		: placeholder;
	return (
		<Dropdown label={ label } displayValue={ displayValue } className={ styles.field } showLabel={ false }>
			{ multiple ? (
				<>
					{ options.map( ( option ) => (
						<Menu.CheckboxItem
							key            ={ option }
							className      ={ dropdownStyles.item }
							checked        ={ values.includes( option ) }
							onSelect       ={ ( event ) => event.preventDefault() }
							onCheckedChange={ ( checked ) =>
								onChange(
									checked ? [ ...values, option ] : values.filter( ( value ) => value !== option )
								)
							}
						>
							<span className={ dropdownStyles.itemLabel }>{ option }</span>
							<DropdownIndicator />
						</Menu.CheckboxItem>
					) ) }
				</>
			) : (
				<Menu.RadioGroup
					value        ={ values[ 0 ] ?? "" }
					onValueChange={ ( value ) => onChange( value ? [ value ] : [] ) }
				>
					<Menu.RadioItem className={ dropdownStyles.item } value="">
						<span>{ t( "clearSelection" ) }</span>
						<DropdownIndicator />
					</Menu.RadioItem>
					{ options.map( ( option ) => (
						<Menu.RadioItem className={ dropdownStyles.item } key={ option } value={ option }>
							<span className={ dropdownStyles.itemLabel }>{ option }</span>
							<DropdownIndicator />
						</Menu.RadioItem>
					) ) }
				</Menu.RadioGroup>
			) }
			{ options.length === 0 && (
				<div className={ dropdownStyles.empty } role="status">
					{ t( "noLookupOptions" ) }
				</div>
			) }
			{ multiple && (
				<>
					<Menu.Separator className={ styles.separator } />
					<Menu.Item
						className={ dropdownStyles.item }
						disabled ={ values.length === 0 }
						onSelect ={ () => onChange( [] ) }
					>
						{ t( "clearSelection" ) }
					</Menu.Item>
					<Menu.Item className={ dropdownStyles.item }>{ t( "done" ) }</Menu.Item>
				</>
			) }
		</Dropdown>
	);
}
