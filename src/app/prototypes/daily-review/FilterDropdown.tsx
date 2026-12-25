"use client";

import SingleChoiceDropdown, { type SingleChoiceOption } from "@/components/dropdown/SingleChoiceDropdown";
import styles from "./filterDropdown.module.css";

type Props = {
	label: string;
	value: string;
	options: SingleChoiceOption[];
	onChange: ( value: string ) => void;
};

export default function FilterDropdown( { label, value, options, onChange }: Props ) {
	return (
		<div className={ styles.filterDropdown }>
			<SingleChoiceDropdown label={ label } value={ value } options={ options } onChange={ onChange } />
		</div>
	);
}
