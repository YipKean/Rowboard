"use client";

import { resolvePeriod, shiftDay, validDays } from "@/lib/dashboard/periods";
import { useZone } from "@/lib/dashboard/useTimeZone";
import { formatUtcDay } from "@/lib/i18n/format";
import { Button } from "@/components/ui/button/Button";
import ChoiceDropdown from "@/components/dropdown/ChoiceDropdown";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import { useTranslations } from "next-intl";
import { isEmptyOperator, numericOperators, type PreFilterField } from "@/lib/dashboard/preFilters";
import { newCondition, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import styles from "./reviewEditor.module.css";

/**
 * Whose filter a row edits, which decides the operators beside the field type's own: a dashboard table or
 * chart, a prototype's, or Make negative when.
 */
export type FilterEditorContext = "production" | "prototype" | "negativeRule";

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
	context: FilterEditorContext;
	removeDisabled?: boolean;
	inputClassName?: string;
	onChange: ( changes: Partial<ConditionDraft> ) => void;
	onRemove: () => void;
};

type PastDaysProps = {
	inputId: string;
	value: string;
	invalid: boolean;
	hint?: string;
	onChange: ( value: string ) => void;
};

function PastDaysField( { inputId, value, invalid, hint, onChange }: PastDaysProps ) {
	const t      = useTranslations( "review.preFilters" );
	const hintId = `${ inputId }-hint`;
	return (
		<div className={ styles.preFilterGroup }>
			<label className={ styles.preFilterLabel } htmlFor={ inputId }>
				{ t( "days" ) }
			</label>
			<div className={ styles.preFilterDays }>
				<input
					id              ={ inputId }
					type            ="number"
					min             ={ 1 }
					max             ={ 3650 }
					step            ={ 1 }
					value           ={ value }
					aria-invalid    ={ invalid }
					aria-describedby={ hint ? hintId : undefined }
					onChange        ={ ( event ) => onChange( event.target.value ) }
				/>
				{ [ 7, 30, 90 ].map( ( n ) => (
					<Button key={ n } aria-pressed={ Number( value ) === n } onClick={ () => onChange( String( n ) ) }>
						{ t( "shortcut", { count: String( n ) } ) }
					</Button>
				) ) }
			</div>
			{ hint && (
				<p id={ hintId } className={ styles.preFilterHint }>
					{ hint }
				</p>
			) }
		</div>
	);
}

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
	context,
	removeDisabled = false,
	inputClassName,
	onChange,
	onRemove,
}: Props ) {
	const t                       = useTranslations( "review.preFilters" );
	const field                   = fields.find( ( item ) => item.id === condition.fieldId );
	const changeField             = ( fieldId: string ) => {
		const next = fields.find( ( item ) => item.id === fieldId );
		if ( next ) {
			onChange( newCondition( next, context === "production" ) );
		}
	};
	const { today, zone, device } = useZone();
	const { operator }            = condition;
	const count                   = Number( condition.value );
	const past                    = operator === "pastDays";
	const month                   = operator === "lastMonth" || operator === "thisMonth";
	let period;
	if ( today && month ) {
		period = resolvePeriod( { operator }, today );
	}
	if ( today && past && validDays( count ) ) {
		period = resolvePeriod( { operator: "pastDays", value: count }, today );
	}
	let range;
	if ( period ) {
		const start = formatUtcDay( period.start );
		const end   = formatUtcDay( shiftDay( period.end, -1 ) );
		range       = t( "daysRange", { start, end } ) + ( zone === device ? "" : " · " + zone );
	}
	const invalidDays             = past && !validDays( count );
	const checksEmpty             = isEmptyOperator( condition.operator );
	const emptyChecks             = context !== "negativeRule";
	const textChecks              = [ { value: "contains", label: containsLabel } ];
	if ( context === "production" ) {
		textChecks.push( { value: "equals", label: t( "equals" ) } );
	}
	const byType                  = {
		lookup: [
			{ value: "in", label: t( "isAnyOf" ) },
			...( context === "production" ? [ { value: "notIn", label: t( "isNoneOf" ) } ] : [] ),
		],
		text: textChecks,
		date: [
			...( context === "production"
				? [
						{ value: "pastDays", label: t( "pastDays" ) },
						{ value: "thisMonth", label: t( "thisMonth" ) },
						{ value: "lastMonth", label: t( "lastMonth" ) },
					]
				: [] ),
			{ value: "before", label: t( "before" ) },
			{ value: "after", label: t( "after" ) },
		],
		number: numericOperators.map( ( operator: string ) => ( { value: operator, label: operator } ) ),
		boolean: [
			{ value: "true", label: t( "isTrue" ) },
			{ value: "false", label: t( "isFalse" ) },
		],
	};
	const operators               = [
		...( field ? byType[ field.type ] : [] ),
		...( emptyChecks
			? [
					{ value: "empty", label: t( "isEmpty" ) },
					{ value: "notEmpty", label: t( "isNotEmpty" ) },
				]
			: [] ),
	];
	const changeFlag              = ( value: string ) =>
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
				<div className={ styles.preFilterGroup }>
					<SingleChoiceDropdown
						label   ={ operatorLabel }
						value   ={ condition.operator }
						options ={ operators }
						onChange={ ( operator ) =>
							onChange(
								field.type === "date"
									? { operator, value: operator === "pastDays" ? "30" : "" }
									: { operator }
							)
						}
					/>
					{ month && range && <p className={ styles.preFilterHint }>{ range }</p> }
				</div>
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
			{ past && (
				<PastDaysField
					inputId ={ inputId }
					value   ={ condition.value }
					invalid ={ invalidDays }
					hint    ={ invalidDays ? t( "daysInvalid" ) : range }
					onChange={ ( value ) => onChange( { value } ) }
				/>
			) }
			{ !past && !month && ( field?.type === "date" || field?.type === "number" ) && !checksEmpty && (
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
			{ !removeDisabled && (
				<Button variant="destructive" className={ styles.preFilterRemove } onClick={ onRemove }>
					{ removeLabel }
				</Button>
			) }
		</fieldset>
	);
}
