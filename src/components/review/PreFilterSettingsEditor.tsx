"use client";

import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import FilterConditionEditor, { type FilterEditorContext } from "@/components/review/FilterConditionEditor";
import { conditionDraft, conditionOf, newCondition, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import {
	MAX_FILTER_CONDITIONS,
	MAX_PRE_FILTERS,
	parsePreFilter,
	PreFilterError,
	type PreFilter,
	type PreFilterField,
} from "@/lib/dashboard/preFilters";
import styles from "./reviewEditor.module.css";

type FilterDraft = { id: string; label: string; enabled: boolean; conditions: ConditionDraft[] };

export default function PreFilterSettingsEditor( {
	fields,
	filters,
	onChange,
	filterNamePlaceholder,
	context = "prototype",
}: {
	fields: PreFilterField[];
	filters: PreFilter[];
	onChange: ( filters: PreFilter[] ) => void;
	filterNamePlaceholder?: string;
	context?: FilterEditorContext;
} ) {
	const t                     = useTranslations( "review.preFilters" );
	const id                    = useId();
	const [ draft, setDraft ]   = useState<FilterDraft | null>( null );
	const [ opened, setOpened ] = useState<FilterDraft | null>( null );
	useUnsavedEditor( !!draft && JSON.stringify( draft ) !== JSON.stringify( opened ) );
	const [ error, setError ]   = useState( "" );
	const nameInput             = useRef<HTMLInputElement>( null );
	const draftId               = draft?.id;
	useEffect( () => {
		if ( draftId ) {
			nameInput.current?.focus( { preventScroll: true } );
			const body  = nameInput.current?.closest<HTMLElement>( "[data-modal-body]" );
			const label = nameInput.current?.parentElement;
			if ( body && label ) {
				body.scrollTop += label.getBoundingClientRect().top - body.getBoundingClientRect().top - 18;
			}
		}
	}, [ draftId ] );
	const updateCondition       = ( index: number, changes: Partial<ConditionDraft> ) => {
		setError( "" );
		setDraft( ( current ) =>
			current
				? {
						...current,
						conditions: current.conditions.map( ( condition, conditionIndex ) =>
							conditionIndex === index ? { ...condition, ...changes } : condition
						),
					}
				: null
		);
	};
	const startDraft            = ( filter?: PreFilter ) => {
		if ( fields.length === 0 ) {
			return;
		}
		setError( "" );
		const next: FilterDraft = filter
			? { ...filter, conditions: filter.conditions.map( conditionDraft ) }
			: {
					id: `filter-${ Date.now().toString( 36 ) }-${ Math.random().toString( 36 ).slice( 2, 8 ) }`,
					label: "",
					enabled: true,
					conditions: [
						newCondition(
							fields.find( ( field ) => field.id === "category" ) ?? fields[ 0 ],
							context === "production"
						),
					],
				};
		setDraft( next );
		setOpened( next );
	};
	const save                  = () => {
		if ( !draft ) {
			return;
		}
		try {
			const conditions = draft.conditions.map( ( condition ) => conditionOf( condition, fields ) );
			const enabled    = filters.find( ( item ) => item.id === draft.id )?.enabled ?? true;
			const filter     = parsePreFilter( { ...draft, enabled, conditions }, fields );
			if (
				filters.some(
					( item ) => item.id !== filter.id && item.label.toLowerCase() === filter.label.toLowerCase()
				)
			) {
				setError( t( "duplicate" ) );
				return;
			}
			onChange(
				filters.some( ( item ) => item.id === filter.id )
					? filters.map( ( item ) => ( item.id === filter.id ? filter : item ) )
					: [ ...filters, filter ]
			);
			setDraft( null );
		} catch ( issue ) {
			if ( !( issue instanceof PreFilterError ) ) {
				setError( t( "check" ) );
			} else if ( issue.code === "invalidCondition" ) {
				setError( t( issue.code, { field: issue.field ?? t( "fallbackField" ) } ) );
			} else if ( issue.code === "invalidFilter" ) {
				setError( t( issue.code, { max: MAX_FILTER_CONDITIONS } ) );
			} else {
				setError( t( issue.code ) );
			}
		}
	};
	const setEnabled            = ( filterId: string, enabled: boolean ) =>
		onChange( filters.map( ( item ) => ( item.id === filterId ? { ...item, enabled } : item ) ) );
	return (
		<section className={ styles.preFilterSettings } aria-label={ t( "title" ) }>
			<h3>{ t( "title" ) }</h3>
			<p className={ styles.subtle }>{ t( "intro" ) }</p>
			<div className={ styles.preFilterList }>
				{ filters.map( ( filter ) => (
					<div className={ styles.preFilterRow } key={ filter.id }>
						<label>
							<input
								type      ="checkbox"
								aria-label={ t( "show", { filter: filter.label } ) }
								checked   ={ filter.enabled }
								onChange  ={ ( event ) => setEnabled( filter.id, event.target.checked ) }
							/>
							<span>{ filter.label }</span>
						</label>
						<div className={ styles.tableFieldActions }>
							<Button
								iconOnly
								type      ="button"
								aria-label={ t( "edit", { filter: filter.label } ) }
								title     ={ t( "edit", { filter: filter.label } ) }
								onClick   ={ () => startDraft( filter ) }
							>
								<ActionIcon action="edit" />
							</Button>
							<Button
								variant   ="destructive"
								iconOnly
								type      ="button"
								aria-label={ t( "delete", { filter: filter.label } ) }
								title     ={ t( "delete", { filter: filter.label } ) }
								onClick   ={ () => {
									onChange( filters.filter( ( item ) => item.id !== filter.id ) );
									if ( draft?.id === filter.id ) {
										setDraft( null );
									}
								} }
							>
								<ActionIcon action="delete" />
							</Button>
						</div>
					</div>
				) ) }
			</div>
			{ !draft && (
				<Button
					type    ="button"
					disabled={ filters.length >= MAX_PRE_FILTERS }
					onClick ={ () => startDraft() }
				>
					{ t( "add" ) }
				</Button>
			) }
			{ draft && (
				<div className={ styles.preFilterDraft }>
					<label className={ styles.preFilterLabel }>
						{ t( "name" ) }
						<input
							ref        ={ nameInput }
							aria-label ={ t( "name" ) }
							maxLength  ={ 40 }
							value      ={ draft.label }
							placeholder={ filterNamePlaceholder ?? t( "example" ) }
							onChange   ={ ( event ) => {
								setDraft( { ...draft, label: event.target.value } );
								setError( "" );
							} }
						/>
					</label>
					{ draft.conditions.map( ( condition, index ) => {
						const number = { position: index + 1 };
						return (
							<FilterConditionEditor
								key             ={ index }
								fields          ={ fields }
								condition       ={ condition }
								legend          ={ t( index > 0 ? "andCondition" : "condition", number ) }
								fieldLabel      ={ t( "conditionField", number ) }
								optionsLabel    ={ t( "conditionOptions", number ) }
								operatorLabel   ={ t( "conditionOperator", number ) }
								valueLabel      ={ t( "conditionValue", number ) }
								textLabel       ={ t( "conditionText", number ) }
								dateValueLabel  ={ t( "date" ) }
								numberValueLabel={ t( "number" ) }
								containsLabel   ={ t( "contains" ) }
								removeLabel     ={ t( "removeNamedCondition", number ) }
								inputId         ={ `${ id }-${ index }` }
								context         ={ context }
								removeDisabled  ={ draft.conditions.length === 1 }
								onChange        ={ ( changes ) => updateCondition( index, changes ) }
								onRemove        ={ () =>
									setDraft( {
										...draft,
										conditions: draft.conditions.filter(
											( item, itemIndex ) => itemIndex !== index
										),
									} )
								}
							/>
						);
					} ) }
					<Button
						type    ="button"
						disabled={ draft.conditions.length >= MAX_FILTER_CONDITIONS }
						onClick ={ () =>
							setDraft( {
								...draft,
								conditions: [
									...draft.conditions,
									newCondition( fields[ 0 ], context === "production" ),
								],
							} )
						}
					>
						{ t( "addCondition" ) }
					</Button>
					{ error && (
						<p className={ styles.formError } role="alert">
							{ error }
						</p>
					) }
					<div className={ styles.preFilterDraftActions }>
						<Button
							type   ="button"
							onClick={ () => {
								setDraft( null );
								setError( "" );
							} }
						>
							{ t( "cancel" ) }
						</Button>
						<Button variant="primary" type="button" onClick={ save }>
							{ t( "save" ) }
						</Button>
					</div>
				</div>
			) }
		</section>
	);
}
