import { useTranslations } from "next-intl";
import {
	useEffect,
	useId,
	useImperativeHandle,
	useRef,
	useState,
	type FormEvent,
	type ReactNode,
	type Ref,
} from "react";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import { Button } from "@/components/ui/button/Button";
import { sourceKeyLabel } from "@/lib/datasets/fieldDiscovery";
import { MAX_MERCHANT, type FormatDocument } from "@/lib/messageFormats/document";
import type { SeenApp } from "@/lib/messageFormats/recentMessages";
import {
	BUILT_IN_FIELDS,
	CURRENCIES,
	fieldKey,
	isBuiltInField,
	isUsableFieldKey,
	MAX_FIELDS,
	MAX_WORDING,
	typedCurrency,
	wordingFields,
	wordingProblem,
	type FieldKind,
} from "@/lib/messageFormats/wording";
import { FieldButton } from "./FieldPanel";
import { customFieldsOf, draftTypes, tryDraft, type FormatDraft, type Trial } from "./formatDraft";
import KindChoice from "./KindChoice";
import styles from "./messageFormats.module.css";
import { useFieldLabel } from "./WordingText";

export type EditorHandle = { insert: ( name: string ) => void };

type Change = ( changes: Partial<FormatDraft> ) => void;

/** The typed text again, behind the box, so the fields in it stand out. */
function Highlights( { wording, known }: { wording: string; known: ( key: string ) => boolean } ) {
	return (
		<div className={ styles.highlights } aria-hidden="true">
			{ wording.split( /(\{[^{}]*\})/ ).map( ( part, index ) => {
				if ( index % 2 === 0 ) {
					return part;
				}
				const key = fieldKey( part );
				return (
					<mark key={ index } data-own={ !isBuiltInField( key ) } data-new={ !known( key ) }>
						{ part }
					</mark>
				);
			} ) }
			{ "\u200b" }
		</div>
	);
}

/** The custom fields in the wording that need a word: new ones, and ones the open view does not show yet. */
function ColumnFields( {
	types,
	knownTypes,
	draft,
	without,
	onChange,
}: {
	types: Record<string, FieldKind>;
	knownTypes: Readonly<Record<string, FieldKind>>;
	draft: FormatDraft;
	without: Props["without"];
	onChange: Change;
} ) {
	const t = useTranslations( "messageFormats.editor" );
	return customFieldsOf( draft.wording )
		.filter( ( key ) => isUsableFieldKey( key ) && ( Object.hasOwn( types, key ) || without( key ) > 0 ) )
		.map( ( key ) => (
			<div key={ key } className={ styles.introduced }>
				{ Object.hasOwn( types, key ) ? (
					<>
						<p>
							<strong>{ t( "newField", { field: `{${ key }}` } ) }</strong>{ " " }
							{ t( "newFieldHint", { label: sourceKeyLabel( key ) } ) }
						</p>
						{ Object.hasOwn( knownTypes, key ) ? (
							<p>{ t( "knownType", { type: types[ key ] } ) }</p>
						) : (
							<KindChoice
								label   ={ t( "kind", { field: key } ) }
								value   ={ types[ key ] }
								options ={ [
									{ value: "text", label: t( "text" ) },
									{ value: "number", label: t( "number" ) },
								] }
								onChange={ ( next ) => onChange( { types: { ...draft.types, [ key ]: next } } ) }
							/>
						) }
					</>
				) : (
					<p>
						<strong>{ t( "notShown", { field: `{${ key }}` } ) }</strong>
					</p>
				) }
				{ without( key ) > 0 && (
					<label className={ styles.check }>
						<input
							type    ="checkbox"
							checked ={ !draft.hidden.includes( key ) }
							onChange={ ( event ) =>
								onChange( {
									hidden: event.target.checked
										? draft.hidden.filter( ( name ) => name !== key )
										: [ ...draft.hidden, key ],
								} )
							}
						/>
						<span>{ t( "show", { count: without( key ) } ) }</span>
					</label>
				) }
			</div>
		) );
}

function MoneyAndMerchant( { draft, onChange }: { draft: FormatDraft; onChange: Change } ) {
	const t         = useTranslations( "messageFormats.editor" );
	const direction = useTranslations( "messageFormats.direction" );
	const id        = useId();
	const fields    = wordingFields( draft.wording );
	const typed     = typedCurrency( draft.wording );
	if ( fields.length === 0 ) {
		return null;
	}
	return (
		<div className={ styles.pair }>
			{ fields.includes( "amount" ) && (
				<div>
					<p className={ styles.label }>{ t( "money" ) }</p>
					<KindChoice
						label   ={ t( "money" ) }
						value   ={ draft.direction }
						options ={ [
							{ value: "credit", label: direction( "credit" ) },
							{ value: "debit", label: direction( "debit" ) },
						] }
						onChange={ ( next ) => onChange( { direction: next } ) }
					/>
					{ typed ? (
						<p className={ styles.hint }>{ t( "currencyTyped", { currency: typed } ) }</p>
					) : (
						<SingleChoiceDropdown
							showLabel
							label   ={ t( "currency" ) }
							value   ={ draft.currency }
							options ={ CURRENCIES.map( ( code ) => ( { value: code, label: code } ) ) }
							onChange={ ( currency ) => onChange( { currency } ) }
						/>
					) }
				</div>
			) }
			{ !fields.includes( "merchant" ) && (
				<div>
					<label className={ styles.label } htmlFor={ `${ id }-merchant` }>
						{ t( "merchant" ) }
					</label>
					<input
						id          ={ `${ id }-merchant` }
						value       ={ draft.merchant }
						maxLength   ={ MAX_MERCHANT }
						autoComplete="off"
						onChange    ={ ( event ) => onChange( { merchant: event.target.value } ) }
					/>
					<p className={ styles.hint }>{ t( "merchantHint", { field: "{merchant}" } ) }</p>
				</div>
			) }
		</div>
	);
}

function useMismatchText() {
	const t = useTranslations( "messageFormats.editor.mismatch" );
	return ( mismatch: Extract<Trial, { fits: false }>["mismatch"] ) => {
		switch ( mismatch?.reason ) {
			case "words":
				return t( mismatch.found ? "words" : "wordsEnd", mismatch );
			case "wordsAfter":
				return t( "wordsAfter", { expected: mismatch.expected, field: `{${ mismatch.field }}` } );
			case "number":
				return t( mismatch.found ? "number" : "numberEnd", {
					found: mismatch.found,
					field: `{${ mismatch.field }}`,
				} );
			case "rest":
				return t( "rest", { found: mismatch.found, field: "{text}" } );
			default:
				return t( "other" );
		}
	};
}

function TrialResult( { trial }: { trial: Trial } ) {
	const t                            = useTranslations( "messageFormats.editor" );
	const direction                    = useTranslations( "messageFormats.direction" );
	const label                        = useFieldLabel();
	const explain                      = useMismatchText();
	if ( !trial.fits ) {
		return <p className={ styles.misfit }>{ explain( trial.mismatch ) }</p>;
	}
	const { result }                   = trial;
	const facts: [string, ReactNode][] = [];
	if ( result.amount !== null ) {
		facts.push( [ t( "amount" ), `${ result.currency } ${ result.amount }` ] );
		facts.push( [ t( "direction" ), direction( result.direction ?? "none" ) ] );
	}
	if ( result.merchant ) {
		facts.push( [ t( "merchantValue" ), result.merchant ] );
	}
	facts.push(
		...Object.entries( result.values ).map( ( [ key, value ] ) => [ label( key ), value ] as [string, ReactNode] )
	);
	return (
		<div className={ styles.fit }>
			<p>{ facts.length ? t( "fits" ) : t( "fitsNothing" ) }</p>
			<dl>
				{ facts.map( ( [ name, value ] ) => (
					<div key={ name }>
						<dt>{ name }</dt>
						<dd>{ value }</dd>
					</div>
				) ) }
			</dl>
		</div>
	);
}

type Props = {
	draft: FormatDraft;
	document: FormatDocument;
	apps: readonly SeenApp[];
	knownTypes: Readonly<Record<string, FieldKind>>;
	/** How many live tables of the open view do not show a custom field yet. */
	without: ( key: string ) => number;
	suggestions: readonly { line: string }[];
	ref: Ref<EditorHandle>;
	onChange: Change;
	/** Saves and returns what went wrong, in words, or null. */
	onSave: ( types: Record<string, FieldKind> ) => Promise<string | null>;
	onCancel: () => void;
};

export default function FormatEditor( {
	draft,
	document: formats,
	apps,
	knownTypes,
	without,
	suggestions,
	ref,
	onChange,
	onSave,
	onCancel,
}: Props ) {
	const t                           = useTranslations( "messageFormats.editor" );
	const problemT                    = useTranslations( "messageFormats.wording" );
	const groupsT                     = useTranslations( "messageFormats.groups" );
	const id                          = useId();
	const wordingRef                  = useRef<HTMLTextAreaElement>( null );
	const [ asked, setAsked ]         = useState( false );
	const [ saving, setSaving ]       = useState( false );
	const [ saveError, setSaveError ] = useState( "" );
	const { wording }                 = draft;
	const problem                     = wordingProblem( wording );
	const types                       = draftTypes( draft, formats.fields, knownTypes );
	const fields                      = {
		...formats.fields,
		...Object.fromEntries( Object.entries( types ).map( ( [ key, type ] ) => [ key, { type } ] ) ),
	};
	const trial                       = tryDraft( draft, fields );
	const problemText                 =
		problem && problemT( problem, { max: problem === "tooLong" ? MAX_WORDING : MAX_FIELDS } );
	const error                       = saveError || ( asked && problemText ) || "";
	const known                       = ( key: string ) => isBuiltInField( key ) || Object.hasOwn( formats.fields, key );
	const appOptions                  = [
		{ value: "", label: t( "anyApp" ) },
		...apps.map( ( app ) => ( { value: app.packageName, label: app.appName || app.packageName } ) ),
		...( draft.packageName && !apps.some( ( app ) => app.packageName === draft.packageName )
			? [ { value: draft.packageName, label: draft.packageName } ]
			: [] ),
	];

	useEffect( () => {
		const box = wordingRef.current;
		box?.focus( { preventScroll: true } );
		box?.setSelectionRange( box.value.length, box.value.length );
		box?.scrollIntoView?.( { block: "center" } );
	}, [] );

	function insert( name: string ) {
		const box = wordingRef.current;
		if ( !box ) {
			return;
		}
		// Replaces the selected words, so choosing a field turns the part that changes into it.
		box.focus( { preventScroll: true } );
		box.setRangeText( `{${ name }}`, box.selectionStart, box.selectionEnd, "end" );
		onChange( { wording: box.value } );
	}
	useImperativeHandle( ref, () => ( { insert } ) );

	async function submit( event: FormEvent ) {
		event.preventDefault();
		setAsked( true );
		if ( problem ) {
			wordingRef.current?.focus();
			return;
		}
		setSaving( true );
		const failed = await onSave( types );
		// A saved editor has left the page.
		if ( failed ) {
			setSaving( false );
			setSaveError( failed );
		}
	}

	function change( changes: Partial<FormatDraft> ) {
		setSaveError( "" );
		onChange( changes );
	}

	return (
		<form
			className ={ styles.editor }
			aria-label={ t( draft.isNew ? "newTitle" : "editTitle" ) }
			onSubmit  ={ submit }
		>
			<h4>{ t( draft.isNew ? "newTitle" : "editTitle" ) }</h4>
			<div>
				<label className={ styles.label } htmlFor={ `${ id }-wording` }>
					{ t( "wording" ) }
				</label>
				<div className={ styles.typed }>
					<Highlights wording={ wording } known={ known } />
					<textarea
						ref             ={ wordingRef }
						id              ={ `${ id }-wording` }
						rows            ={ 2 }
						value           ={ wording }
						spellCheck      ={ false }
						autoCapitalize  ="off"
						placeholder     ={ t( "example", { field: "{amount}" } ) }
						aria-describedby={ `${ id }-hint` }
						aria-invalid    ={ asked && problem !== null }
						onChange        ={ ( event ) => change( { wording: event.target.value } ) }
					/>
				</div>
				<div className={ styles.nearFields } role="group" aria-label={ t( "fields" ) }>
					{ [ ...BUILT_IN_FIELDS, ...Object.keys( formats.fields ) ].map( ( name ) => (
						<FieldButton key={ name } name={ name } onPick={ insert } />
					) ) }
				</div>
				<p id={ `${ id }-hint` } className={ styles.hint }>
					{ t( "hint" ) }
				</p>
			</div>
			{ draft.isNew && !wording && suggestions.length > 0 && (
				<div>
					<p className={ styles.label }>{ t( "unread" ) }</p>
					<div className={ styles.suggestions }>
						{ suggestions.map( ( { line } ) => (
							<Button
								key    ={ line }
								onClick={ () => {
									change( { wording: line, test: line } );
									wordingRef.current?.focus( { preventScroll: true } );
								} }
							>
								{ line }
							</Button>
						) ) }
					</div>
				</div>
			) }
			<ColumnFields
				types     ={ types }
				knownTypes={ knownTypes }
				draft     ={ draft }
				without   ={ without }
				onChange  ={ change }
			/>
			<MoneyAndMerchant draft={ draft } onChange={ change } />
			<div className={ styles.pair }>
				<div>
					<SingleChoiceDropdown
						showLabel
						label   ={ t( "from" ) }
						value   ={ draft.packageName }
						options ={ appOptions }
						onChange={ ( packageName ) => change( { packageName } ) }
					/>
					{ apps.length === 0 && <p className={ styles.hint }>{ t( "fromHint" ) }</p> }
				</div>
				{ formats.groups.length > 0 && (
					<SingleChoiceDropdown
						showLabel
						label      ={ t( "group" ) }
						value      ={ draft.groupId }
						placeholder={ groupsT( "defaultName" ) }
						options    ={ formats.groups.map( ( group ) => ( { value: group.id, label: group.name } ) ) }
						onChange   ={ ( groupId ) => change( { groupId } ) }
					/>
				) }
			</div>
			<div>
				<label className={ styles.label } htmlFor={ `${ id }-test` }>
					{ t( "test" ) }
				</label>
				<textarea
					id         ={ `${ id }-test` }
					rows       ={ 2 }
					value      ={ draft.test }
					maxLength  ={ 4000 }
					placeholder={ t( "testExample" ) }
					onChange   ={ ( event ) => change( { test: event.target.value } ) }
				/>
				<div role="status">{ trial && <TrialResult trial={ trial } /> }</div>
			</div>
			<div className={ styles.editorActions }>
				{ error && (
					<p className={ styles.error } role="alert">
						{ error }
					</p>
				) }
				<Button onClick={ onCancel }>{ t( "cancel" ) }</Button>
				<Button variant="primary" type="submit" disabled={ saving } aria-busy={ saving }>
					{ t( saving ? "saving" : "save" ) }
				</Button>
			</div>
		</form>
	);
}
