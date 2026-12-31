"use client";

import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { lookupOptions, MAX_LOOKUP_VALUE_LENGTH } from "@/lib/review/state";
import type { LookupDefinition, LookupEdit, LookupSuggestionRule } from "@/lib/review/types";
import { LookupListRules } from "./LookupListRules";
import styles from "./sharedLookupLibrary.module.css";

function _lines( text: string ) {
	return text
		.split( /\r?\n/ )
		.map( ( line ) => line.trim() )
		.filter( Boolean );
}

// Lines that repeat a value already on the list, or each other, ignoring letter case.
function _repeated( lines: string[], taken: string[] ) {
	const seen = new Set( taken.map( ( value ) => value.toLocaleLowerCase() ) );
	return lines.filter( ( line ) => {
		const key = line.toLocaleLowerCase();
		const hit = seen.has( key );
		seen.add( key );
		return hit;
	} );
}

// Edits a list's name, values and Smart Lookup rules in one save. Removing values
// that records hold asks once more, because saving clears them from those records.
export function EditLookupDialog( {
	lookup,
	opener,
	maxValues,
	countValueUse,
	onSave,
	onClose,
}: {
	lookup: LookupDefinition;
	opener: HTMLElement | null;
	maxValues?: number;
	countValueUse: ( id: string, labels: string[] ) => number;
	onSave: ( opened: LookupDefinition, edit: LookupEdit ) => string | null;
	onClose: () => void;
} ) {
	const t                       = useTranslations( "review.lookupLibrary" );
	const format                  = useFormatter();
	const idPrefix                = useId();
	const [ name, setName ]       = useState( lookup.name );
	const [ removed, setRemoved ] = useState<string[]>( [] );
	const [ added, setAdded ]     = useState( "" );
	// Values moved out of the box with Add to list; like the box, they save with Save list.
	const [ staged, setStaged ]   = useState<string[]>( [] );
	// Rules of removed values stay here, so Keep brings them back; the save drops them.
	const [ rules, setRules ]     = useState<LookupSuggestionRule[]>( lookup.rules ?? [] );
	const [ error, setError ]     = useState( "" );
	const [ heldBy, setHeldBy ]   = useState( 0 );
	const backRef                 = useRef<HTMLButtonElement>( null );
	const kept                    = lookup.values.filter( ( value ) => !removed.includes( value ) );
	const typed                   = _lines( added );
	const draftValues             = [ ...new Set( [ ...kept, ...staged, ...typed ] ) ];
	const draftIds                = new Set( lookupOptions( { ...lookup, values: draftValues } ).map( ( option ) => option.id ) );
	const draftLookup             = {
		...lookup,
		name,
		values: draftValues,
		rules: rules.filter( ( rule ) => draftIds.has( rule.optionId ) ),
	};

	useUnsavedEditor(
		name !== lookup.name ||
			removed.length > 0 ||
			typed.length > 0 ||
			staged.length > 0 ||
			JSON.stringify( rules ) !== JSON.stringify( lookup.rules ?? [] )
	);

	// Save leaves the footer when the warning opens, so focus moves to Back.
	useEffect( () => {
		if ( heldBy ) {
			backRef.current?.focus();
		}
	}, [ heldBy ] );

	function toggleValue( value: string ) {
		setError( "" );
		setHeldBy( 0 );
		setRemoved( ( current ) =>
			current.includes( value ) ? current.filter( ( item ) => item !== value ) : [ ...current, value ]
		);
	}

	function stageValues() {
		const repeated = _repeated( typed, [ ...kept, ...staged ] );
		if ( repeated.length ) {
			setError(
				t( "valueExists", {
					values: format.list( [ ...new Set( repeated ) ], { type: "conjunction" } ),
					count: new Set( repeated ).size,
				} )
			);
			return;
		}
		if ( typed.some( ( value ) => value.length > MAX_LOOKUP_VALUE_LENGTH ) ) {
			setError( t( "valueTooLong", { max: MAX_LOOKUP_VALUE_LENGTH } ) );
			return;
		}
		if ( maxValues !== undefined && kept.length + staged.length + typed.length > maxValues ) {
			setError( t( "valueLimit", { max: maxValues } ) );
			return;
		}
		setError( "" );
		setStaged( [ ...staged, ...typed ] );
		setAdded( "" );
	}

	function unstage( value: string ) {
		setStaged( ( current ) => current.filter( ( item ) => item !== value ) );
	}

	// A rules import can bring values the list lacks; they join the values to add.
	function draftRules( _lookupId: string, next: LookupSuggestionRule[], newValues: string[] ) {
		setError( "" );
		setRules( ( current ) => [ ...current.filter( ( rule ) => !draftIds.has( rule.optionId ) ), ...next ] );
		setStaged( ( current ) => [ ...current, ...newValues.filter( ( value ) => !current.includes( value ) ) ] );
	}

	function save() {
		const failure = onSave( lookup, { name, removed, added: [ ...staged, ...typed ].join( "\n" ), rules } );
		if ( failure ) {
			setHeldBy( 0 );
			setError( failure );
			return;
		}
		onClose();
	}

	function requestSave() {
		const records = removed.length ? countValueUse( lookup.id, removed ) : 0;
		if ( records ) {
			setHeldBy( records );
			return;
		}
		save();
	}

	function addLabel() {
		if ( maxValues === undefined ) {
			return t( "add" );
		}
		return t( "addWithCount", { used: draftValues.length, max: maxValues } );
	}

	function footer() {
		if ( heldBy ) {
			return (
				<>
					<Button ref={ backRef } type="button" onClick={ () => setHeldBy( 0 ) }>
						{ t( "back" ) }
					</Button>
					<Button variant="dangerConfirm" type="button" onClick={ save }>
						{ t( "removeAndSave" ) }
					</Button>
				</>
			);
		}
		return (
			<>
				<Button type="button" onClick={ onClose }>
					{ t( "cancel" ) }
				</Button>
				<Button variant="primary" type="submit" form={ `${ idPrefix }-form` }>
					{ t( "saveList" ) }
				</Button>
			</>
		);
	}

	function submit( event: FormEvent ) {
		event.preventDefault();
		requestSave();
	}

	return (
		<Modal
			title    ={ t( "editList" ) }
			opener   ={ opener }
			onClose  ={ onClose }
			footer   ={ footer() }
			className={ styles.editModal }
		>
			<div className={ styles.editLayout }>
				<form id={ `${ idPrefix }-form` } className={ styles.editForm } onSubmit={ submit }>
					<div>
						<label htmlFor={ `${ idPrefix }-name` }>{ t( "listName" ) }</label>
						<input
							id       ={ `${ idPrefix }-name` }
							value    ={ name }
							maxLength={ 40 }
							disabled ={ heldBy > 0 }
							onChange ={ ( event ) => setName( event.target.value ) }
						/>
					</div>
					<fieldset disabled={ heldBy > 0 }>
						<legend>{ t( "currentValues" ) }</legend>
						{ lookup.values.length + staged.length ? (
							<ul className={ styles.editValues }>
								{ staged.map( ( value ) => (
									<li key={ `new-${ value }` } data-added>
										<span>{ value }</span>
										<button
											type      ="button"
											aria-label={ t( "removeValue", { value } ) }
											title     ={ t( "removeValue", { value } ) }
											onClick   ={ () => unstage( value ) }
										>
											<ActionIcon action="close" />
										</button>
									</li>
								) ) }
								{ lookup.values.map( ( value ) => {
									const isRemoved = removed.includes( value );
									return (
										<li key={ value } data-removed={ isRemoved || undefined }>
											<span>{ value }</span>
											<button
												type      ="button"
												aria-label={ t( isRemoved ? "keepValue" : "removeValue", {
													value,
												} ) }
												title     ={ t( isRemoved ? "keepValue" : "removeValue", { value } ) }
												onClick   ={ () => toggleValue( value ) }
											>
												<ActionIcon action={ isRemoved ? "undo" : "close" } />
											</button>
										</li>
									);
								} ) }
							</ul>
						) : (
							<p className={ styles.editHint }>{ t( "empty" ) }</p>
						) }
						{ staged.length > 0 && (
							<p className={ styles.editHint }>{ t( "addedHint", { count: staged.length } ) }</p>
						) }
						{ removed.length > 0 && (
							<p className={ styles.editHint }>{ t( "removedHint", { count: removed.length } ) }</p>
						) }
					</fieldset>
					<div>
						<label htmlFor={ `${ idPrefix }-add` }>{ addLabel() }</label>
						<textarea
							id         ={ `${ idPrefix }-add` }
							value      ={ added }
							rows       ={ 3 }
							maxLength  ={ 1500 }
							disabled   ={ heldBy > 0 }
							placeholder={ t( "onePerLine" ) }
							onChange   ={ ( event ) => setAdded( event.target.value ) }
						/>
						<div className={ styles.editAddActions }>
							<Button
								type    ="button"
								disabled={ !typed.length || heldBy > 0 }
								onClick ={ stageValues }
							>
								{ t( "addToList" ) }
							</Button>
						</div>
					</div>
				</form>
				<section
					className      ={ styles.editRules }
					aria-labelledby={ `${ idPrefix }-rules` }
					inert          ={ heldBy > 0 }
				>
					<h3 id={ `${ idPrefix }-rules` }>{ t( "smartLookup" ) }</h3>
					<p className={ styles.editHint }>{ t( "smartLookupHint" ) }</p>
					<LookupListRules lookup={ draftLookup } onSave={ draftRules } />
				</section>
				{ heldBy > 0 && (
					<p className={ styles.editWarning } role="alert">
						{ t( "removeWarning", {
							values: format.list( removed, { type: "conjunction" } ),
							count: removed.length,
							records: heldBy,
						} ) }
					</p>
				) }
				{ error && (
					<p className={ styles.formError } role="alert">
						{ error }
					</p>
				) }
			</div>
		</Modal>
	);
}
