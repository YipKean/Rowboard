"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { Button } from "@/components/ui/button/Button";
import FilterConditionEditor, { type FilterEditorContext } from "@/components/review/FilterConditionEditor";
import editorStyles from "@/components/review/reviewEditor.module.css";
import { newCondition, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import { MAX_FILTER_CONDITIONS, type PreFilterField } from "@/lib/dashboard/preFilters";
import styles from "./charts.module.css";

type Props = {
	fields: readonly PreFilterField[];
	conditions: ConditionDraft[];
	onChange: ( conditions: ConditionDraft[] ) => void;
	context?: FilterEditorContext;
	copy?: "charts" | "cards";
};

export default function ChartFilterEditor( {
	fields,
	conditions,
	onChange,
	context = "prototype",
	copy: requestedCopy,
}: Props ) {
	const copy   = context === "negativeRule" ? "review.negativeRule" : ( requestedCopy ?? "charts" );
	const t      = useTranslations( copy as "charts" );
	const id     = useId();
	const update = ( index: number, changes: Partial<ConditionDraft> ) =>
		onChange(
			conditions.map( ( condition, position ) =>
				position === index ? { ...condition, ...changes } : condition
			)
		);
	const remove = ( index: number ) =>
		onChange( conditions.filter( ( condition, position ) => position !== index ) );
	const add    = () => {
		if ( fields.length > 0 && conditions.length < MAX_FILTER_CONDITIONS ) {
			onChange( [ ...conditions, newCondition( fields[ 0 ], context === "production" ) ] );
		}
	};

	return (
		<section className={ styles.filters } aria-labelledby={ `${ id }-title` }>
			<h3 id={ `${ id }-title` }>{ t( "filtersTitle" ) }</h3>
			<p className={ editorStyles.subtle }>{ t( "filtersIntro" ) }</p>
			{ conditions.map( ( condition, index ) => {
				const position = { position: index + 1 };
				return (
					<FilterConditionEditor
						key             ={ index }
						fields          ={ fields }
						condition       ={ condition }
						legend          ={ t( "filterNumber", position ) }
						fieldLabel      ={ t( "filterField", position ) }
						optionsLabel    ={ t( "filterOptions", position ) }
						operatorLabel   ={ t( "filterOperator", position ) }
						valueLabel      ={ t( "filterValue", position ) }
						textLabel       ={ t( "filterText", position ) }
						dateValueLabel  ={ t( "dateValue" ) }
						numberValueLabel={ t( "numberValue" ) }
						containsLabel   ={ t( "contains" ) }
						removeLabel     ={ t( "removeFilter", position ) }
						inputId         ={ `${ id }-${ index }` }
						inputClassName  ={ styles.plainInput }
						context         ={ context }
						onChange        ={ ( changes ) => update( index, changes ) }
						onRemove        ={ () => remove( index ) }
					/>
				);
			} ) }
			<Button
				type    ="button"
				disabled={ fields.length === 0 || conditions.length >= MAX_FILTER_CONDITIONS }
				onClick ={ add }
			>
				{ t( "addFilter" ) }
			</Button>
		</section>
	);
}
