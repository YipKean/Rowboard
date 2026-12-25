"use client";

import { Button } from "@/components/ui/button/Button";
import ChoiceDropdown from "@/components/dropdown/ChoiceDropdown";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import { useTranslations } from "next-intl";
import { isEmptyOperator, numericOperators, type PreFilterField } from "@/lib/dashboard/preFilters";
import { newCondition, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import styles from "./reviewEditor.module.css";

type Props = {
	fields: readonly PreFilterField[];
	condition: ConditionDraft;
	legend: string;
	fieldLabel: string;
	optionsLabel: string;
	operatorLabel: string;
	valueLabel: string;
	textLabel: string;
	dateValueLabel: string;
	numberValueLabel: string;
	containsLabel: string;
	removeLabel: string;
	inputId: string;
	// Offers Is empty and Is not empty beside the operators for the field's type.
	emptyChecks?: boolean;
	removeDisabled?: boolean;
	inputClassName?: string;
	onChange: ( changes: Partial<ConditionDraft> ) => void;
	onRemove: () => void;
};

export default function FilterConditionEditor( {
	fields,
	condition,
	legend,
	fieldLabel,
	optionsLabel,
	operatorLabel,
	valueLabel,
	textLabel,
	dateValueLabel,
	numberValueLabel,
	containsLabel,
	removeLabel,
	inputId,
	emptyChecks = false,
	removeDisabled = false,
	inputClassName,
	onChange,
	onRemove,
}: Props ) {
	const t           = useTranslations( "review.preFilters" );
	const field       = fields.find( ( item ) => item.id === condition.fieldId );
	const changeField = ( fieldId: string ) => {
		const next = fields.find( ( item ) => item.id === fieldId );
		if ( next ) {
			onChange( newCondition( next ) );
		}
	};
	const checksEmpty = isEmptyOperator( condition.operator );
	const byType      = {
		lookup: [ { value: "in", label: t( "isAnyOf" ) } ],
		text: [ { value: "contains", label: containsLabel } ],
		date: [
			{ value: "before", label: t( "before" ) },
			{ value: "after", label: t( "after" ) },
		],
		number: numericOperators.map( ( operator: string ) => ( { value: operator, label: operator } ) ),
		boolean: [
			{ value: "true", label: t( "isTrue" ) },
			{ value: "false", label: t( "isFalse" ) },
		],
	};
	const operators   = [
		...( field ? byType[ field.type ] : [] ),
		...( emptyChecks
			? [
					{ value: "empty", label: t( "isEmpty" ) },
					{ value: "notEmpty", label: t( "isNotEmpty" ) },
				]
			: [] ),
	];
	const changeFlag  = ( value: string ) =>
		onChange( isEmptyOperator( value ) ? { operator: value } : { operator: "is", value } );
	return (
		<fieldset className={ styles.preFilterCondition }>
			<legend>{ legend }</legend>
			<SingleChoiceDropdown
				label   ={ fieldLabel }
				value   ={ condition.fieldId }
				options ={ fields.map( ( item ) => ( { value: item.id, label: item.label } ) ) }
				onChange={ changeField }
			/>
			{ field && field.type !== "boolean" && operators.length > 1 && (
				<SingleChoiceDropdown
					label   ={ operatorLabel }
					value   ={ condition.operator }
					options ={ operators }
					onChange={ ( operator ) => onChange( { operator } ) }
				/>
			) }
			{ field?.type === "lookup" && !checksEmpty && (
				<ChoiceDropdown
					label      ={ optionsLabel }
					placeholder={ t( "chooseOptions" ) }
					options    ={ field.options ?? [] }
					values     ={ condition.values }
					multiple
					onChange   ={ ( values ) => onChange( { values } ) }
				/>
			) }
			{ field?.type === "boolean" && (
				<SingleChoiceDropdown
					label   ={ valueLabel }
					value   ={ checksEmpty ? condition.operator : condition.value }
					options ={ operators }
					onChange={ changeFlag }
				/>
			) }
			{ ( field?.type === "date" || field?.type === "number" ) && !checksEmpty && (
				<label className={ `${ styles.preFilterLabel } ${ inputClassName ?? "" }` } htmlFor={ inputId }>
					{ field.type === "date" ? dateValueLabel : numberValueLabel }
					<input
						id        ={ inputId }
						aria-label={ valueLabel }
						type      ={ field.type === "date" ? "date" : "number" }
						step      ={ field.type === "number" ? "any" : undefined }
						value     ={ condition.value }
						onChange  ={ ( event ) => onChange( { value: event.target.value } ) }
					/>
				</label>
			) }
			{ field?.type === "text" && !checksEmpty && (
				<label className={ `${ styles.preFilterLabel } ${ inputClassName ?? "" }` } htmlFor={ inputId }>
					{ emptyChecks ? t( "text" ) : containsLabel }
					<input
						id        ={ inputId }
						aria-label={ textLabel }
						maxLength ={ 500 }
						value     ={ condition.value }
						onChange  ={ ( event ) => onChange( { value: event.target.value } ) }
					/>
				</label>
			) }
			<Button variant="destructive" type="button" disabled={ removeDisabled } onClick={ onRemove }>
				{ removeLabel }
			</Button>
		</fieldset>
	);
}
