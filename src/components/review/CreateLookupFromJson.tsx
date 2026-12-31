"use client";

import { Button } from "@/components/ui/button/Button";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import ExpandingActionButton from "@/components/ui/expanding-button/ExpandingActionButton";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { parseLookupListJson, type LookupListImport } from "@/lib/review/lookupListJson";
import { LookupRuleError, MAX_RULE_JSON_LENGTH } from "@/lib/review/smartLookup";
import { useRuleIssueMessage } from "./LookupRulesEditor";
import editorStyles from "./reviewEditor.module.css";
import styles from "./sharedLookupLibrary.module.css";

// Option IDs depend on the list ID, which exists only once the list is created, so the
// preview parses against a placeholder and Create parses the same text again.
const PREVIEW_LIST = { id: "lookup-preview", values: [] };

export function CreateLookupFromJson( {
	disabled,
	onCreate,
}: {
	disabled: boolean;
	onCreate: ( name: string, json: string ) => string | null;
} ) {
	const t                       = useTranslations( "review.lookupLibrary" );
	const format                  = useFormatter();
	const ruleIssueMessage        = useRuleIssueMessage( [] );
	const idPrefix                = useId();
	const [ json, setJson ]       = useState( "" );
	const [ preview, setPreview ] = useState<LookupListImport | null>( null );
	const [ name, setName ]       = useState( "" );
	const [ error, setError ]     = useState( "" );
	const [ created, setCreated ] = useState( "" );
	const fileRef                 = useRef<HTMLInputElement>( null );
	const rules                   = preview?.imported.settings.rules ?? [];
	useUnsavedEditor( !!json.trim() );
	const readJson                = ( value: string ) => {
		setJson( value );
		setPreview( null );
		setError( "" );
		setCreated( "" );
	};
	// A newly chosen file replaces the text, so a preview of the old text can no longer be created.
	const readFile                = async ( file: File | undefined ) => {
		if ( !file ) {
			return;
		}
		readJson( "" );
		if ( file.size > MAX_RULE_JSON_LENGTH ) {
			setError( t( "jsonSize", { max: MAX_RULE_JSON_LENGTH } ) );
			return;
		}
		readJson( await file.text() );
	};
	// Cleared after reading, so choosing the same file again still reads it.
	const chooseFile              = ( event: ChangeEvent<HTMLInputElement> ) => {
		const file         = event.target.files?.[ 0 ];
		event.target.value = "";
		void readFile( file );
	};
	const showPreview             = () => {
		try {
			const parsed = parseLookupListJson( json, PREVIEW_LIST );
			setPreview( parsed );
			setName( parsed.name );
			setError( "" );
		} catch ( parseError ) {
			setPreview( null );
			setError(
				parseError instanceof LookupRuleError
					? ruleIssueMessage( parseError.issue )
					: t( "jsonUnreadable" )
			);
		}
	};
	const create                  = ( event: FormEvent<HTMLFormElement> ) => {
		event.preventDefault();
		const createError = onCreate( name, json );
		setError( createError ?? "" );
		if ( createError ) {
			return;
		}
		setCreated( t( "createdFromJson", { name: name.trim() } ) );
		setJson( "" );
		setPreview( null );
	};

	return (
		<SettingsDisclosure className={ styles.fromJson } title={ t( "fromJson" ) }>
			<div className={ styles.fromJsonBody }>
				<p>{ t( "fromJsonHint" ) }</p>
				<label htmlFor={ `${ idPrefix }-json` }>{ t( "jsonLabel" ) }</label>
				<textarea
					id         ={ `${ idPrefix }-json` }
					value      ={ json }
					rows       ={ 6 }
					maxLength  ={ MAX_RULE_JSON_LENGTH }
					placeholder={
						'{"version":1,"name":"Categories","rules":[{"option":"Food","keywords":["cafe"],"match":"contains"}]}'
					}
					onChange   ={ ( event ) => readJson( event.target.value ) }
				/>
				<input
					ref     ={ fileRef }
					hidden
					type    ="file"
					accept  =".json,application/json"
					onChange={ chooseFile }
				/>
				<div className={ editorStyles.ruleImportBar }>
					<ExpandingActionButton
						label        ={ t( "jsonFile" ) }
						expandedWidth={ 232 }
						icon         ={
							<svg aria-hidden="true" viewBox="0 0 24 24">
								<path d="M12 15V4M7 9l5-5 5 5M5 15v5h14v-5" />
							</svg>
						}
						onClick      ={ () => fileRef.current?.click() }
					/>
					<div className={ editorStyles.ruleImportActions }>
						<Button type="button" onClick={ showPreview } disabled={ !json.trim() }>
							{ t( "previewList" ) }
						</Button>
					</div>
				</div>
				{ preview && (
					<form
						className ={ editorStyles.importPreview }
						onSubmit  ={ create }
						aria-label={ t( "previewTitle" ) }
					>
						<p>
							{ t( "previewSummary", {
								values: preview.newValues.length,
								keywords: rules.reduce( ( count, rule ) => count + rule.keywords.length, 0 ),
								duplicates: preview.imported.duplicateKeywords,
							} ) }
						</p>
						<p>{ format.list( preview.newValues, { type: "unit" } ) }</p>
						<p>
							{ preview.imported.conflicts.length
								? t( "previewConflicts", {
										conflicts: format.list( preview.imported.conflicts, { type: "unit" } ),
									} )
								: t( "previewNoConflicts" ) }
						</p>
						<label htmlFor={ `${ idPrefix }-name` }>{ t( "name" ) }</label>
						<input
							id       ={ `${ idPrefix }-name` }
							value    ={ name }
							maxLength={ 40 }
							onChange ={ ( event ) => setName( event.target.value ) }
						/>
						<div className={ styles.formActions }>
							<Button variant="primary" type="submit" disabled={ disabled }>
								{ t( "createList" ) }
							</Button>
							<Button type="button" onClick={ () => setPreview( null ) }>
								{ t( "cancel" ) }
							</Button>
						</div>
					</form>
				) }
				{ error && (
					<p className={ styles.formError } role="alert">
						{ error }
					</p>
				) }
				{ created && (
					<p className={ editorStyles.importNotice } role="status">
						{ created }
					</p>
				) }
			</div>
		</SettingsDisclosure>
	);
}
