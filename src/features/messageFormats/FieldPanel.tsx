import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { addField, removeField, type Change } from "@/lib/messageFormats/changes";
import { formatsUsing, type FormatDocument } from "@/lib/messageFormats/document";
import {
	BUILT_IN_FIELDS,
	fieldKey,
	isBuiltInField,
	isUsableFieldKey,
	type FieldKind,
} from "@/lib/messageFormats/wording";
import KindChoice from "./KindChoice";
import styles from "./messageFormats.module.css";
import { useFormSave } from "./useFormSave";

/** Keeps the keyboard open and the text selected while a field button is pressed. */
export function keepFocus( event: { preventDefault: () => void } ) {
	event.preventDefault();
}

export function FieldButton( { name, onPick }: { name: string; onPick: ( name: string ) => void } ) {
	return (
		<button
			className  ={ styles.fieldButton }
			type       ="button"
			data-own   ={ !isBuiltInField( name ) }
			data-tour  ={ `field-${ name }` }
			onMouseDown={ keepFocus }
			onClick    ={ () => onPick( name ) }
		>
			{ `{${ name }}` }
		</button>
	);
}

type AddProps = {
	knownTypes: Readonly<Record<string, FieldKind>>;
	onAdd: ( key: string, type: FieldKind ) => Promise<string | null>;
	prepareAdded: ( key: string ) => () => void;
	onClose: () => void;
};

function NewFieldForm( { knownTypes, onAdd, prepareAdded, onClose }: AddProps ) {
	const t                                 = useTranslations( "messageFormats.panel" );
	const editorT                           = useTranslations( "messageFormats.editor" );
	const id                                = useId();
	const [ name, setName ]                 = useState( "" );
	const [ kind, setKind ]                 = useState<FieldKind>( "text" );
	const { saving, error, setError, save } = useFormSave();
	const key                               = fieldKey( name );
	const known                             = Object.hasOwn( knownTypes, key ) ? knownTypes[ key ] : null;
	useUnsavedEditor( !!name.trim() || kind !== "text" );

	function submit( event: FormEvent ) {
		event.preventDefault();
		if ( !isUsableFieldKey( key ) ) {
			setError( t( "badName" ) );
			return;
		}
		const added = prepareAdded( key );
		void save( () => onAdd( key, known ?? kind ), added );
	}

	return (
		<form className={ styles.newField } onSubmit={ submit }>
			<div>
				<label htmlFor={ `${ id }-name` }>{ t( "name" ) }</label>
				<input
					autoFocus
					id          ={ `${ id }-name` }
					value       ={ name }
					maxLength   ={ 40 }
					readOnly    ={ saving }
					autoComplete="off"
					placeholder ={ t( "example" ) }
					onChange    ={ ( event ) => {
						setName( event.target.value );
						setError( "" );
					} }
				/>
			</div>
			{ known ? (
				<p>{ editorT( "knownType", { type: known } ) }</p>
			) : (
				<KindChoice
					label   ={ t( "kind" ) }
					value   ={ kind }
					options ={ [
						{ value: "text", label: editorT( "text" ) },
						{ value: "number", label: editorT( "number" ) },
					] }
					disabled={ saving }
					onChange={ setKind }
				/>
			) }
			{ error && (
				<p className={ styles.error } role="alert">
					{ error }
				</p>
			) }
			<div className={ styles.formActions }>
				<Button variant="primary" type="submit" aria-busy={ saving }>
					{ t( "create" ) }
				</Button>
				<Button onClick={ onClose }>{ t( "cancel" ) }</Button>
			</div>
		</form>
	);
}

export default function FieldPanel( {
	document,
	canEdit,
	editing,
	knownTypes,
	preparePick,
	onChange,
}: {
	document: FormatDocument;
	canEdit: boolean;
	editing: boolean;
	knownTypes: Readonly<Record<string, FieldKind>>;
	preparePick: ( name: string ) => () => void;
	/** Saves a change and returns what went wrong, in words, or null. */
	onChange: ( change: Change, added?: Record<string, FieldKind> ) => Promise<string | null>;
} ) {
	const t                     = useTranslations( "messageFormats.panel" );
	const [ adding, setAdding ] = useState( false );
	const [ error, setError ]   = useState( "" );
	const own                   = Object.entries( document.fields );
	const field                 = ( name: string ) =>
		canEdit ? (
			<FieldButton name={ name } onPick={ ( key ) => preparePick( key )() } />
		) : (
			<code data-own={ !isBuiltInField( name ) }>{ `{${ name }}` }</code>
		);

	return (
		<aside className={ styles.panel } aria-label={ t( "title" ) }>
			<header>
				<h3>{ t( "title" ) }</h3>
				<p>{ canEdit ? t( editing ? "insert" : "start" ) : t( "viewer" ) }</p>
			</header>
			<section>
				<h4>{ t( "ready" ) }</h4>
				<ul>
					{ BUILT_IN_FIELDS.map( ( name ) => (
						<li key={ name }>
							{ field( name ) }
							<small>{ t( name ) }</small>
						</li>
					) ) }
				</ul>
			</section>
			<section>
				<h4>{ t( "own" ) }</h4>
				{ own.length === 0 && <p>{ t( "none" ) }</p> }
				<ul>
					{ own.map( ( [ name, { type } ] ) => {
						const count = formatsUsing( document, name ).length;
						return (
							<li key={ name }>
								<div className={ styles.ownField }>
									{ field( name ) }
									{ canEdit && count === 0 && (
										<Button
											iconOnly
											variant   ="destructive"
											aria-label={ t( "remove", { field: name } ) }
											onClick   ={ async () =>
												setError( ( await onChange( removeField( name ) ) ) ?? "" )
											}
										>
											<ActionIcon action="delete" />
										</Button>
									) }
								</div>
								<small>{ t( "usage", { type, count } ) }</small>
							</li>
						);
					} ) }
				</ul>
				{ error && (
					<p className={ styles.error } role="alert">
						{ error }
					</p>
				) }
			</section>
			{ canEdit && adding && (
				<NewFieldForm
					knownTypes  ={ knownTypes }
					onAdd       ={ ( key, type ) => onChange( addField( key, type ), { [ key ]: type } ) }
					prepareAdded={ ( key ) => {
						const pick = preparePick( key );
						return () => {
							pick();
							setAdding( false );
						};
					} }
					onClose     ={ () => setAdding( false ) }
				/>
			) }
			{ canEdit && !adding && (
				<Button onClick={ () => setAdding( true ) }>
					<ActionIcon action="add" />
					{ t( "add" ) }
				</Button>
			) }
		</aside>
	);
}
