"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Modal } from "@/components/ui/dialog/Modal";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import type { LookupRuleDraft, DashboardReview } from "./useDashboardReview";
import styles from "./saveLookupRuleDialog.module.css";

const errorKeys = {
	keywordEmpty: "saveRuleKeywordEmpty",
	keywordLong: "saveRuleKeywordLong",
	keywordNoLettersOrNumbers: "saveRuleKeywordChars",
	keywordLimit: "saveRuleKeywordLimit",
	staleField: "saveRuleStaleField",
	staleLookup: "saveRuleStaleLookup",
	missingOption: "saveRuleMissingOption",
	keywordOwnedByOtherValue: "saveRuleKeywordOwned",
	smartLookupDisabled: "saveRuleLookupUnavailable",
	noSourceFields: "saveRuleLookupUnavailable",
	invalidRules: "saveRuleLookupUnavailable",
} as const;

export default function SaveLookupRuleDialog( {
	draft,
	review,
	onClose,
}: {
	draft: LookupRuleDraft;
	review: DashboardReview;
	onClose: () => void;
} ) {
	const t                         = useTranslations( "review.cell" );
	const sources                   = draft.sources.filter( ( source ) => source.text.trim() );
	const [ sourceId, setSourceId ] = useState( sources[ 0 ]?.id ?? "" );
	const selectedSource            = sources.find( ( source ) => source.id === sourceId ) ?? sources[ 0 ];
	const [ keyword, setKeyword ]   = useState( selectedSource?.text ?? "" );
	const [ error, setError ]       = useState( "" );
	useUnsavedEditor( keyword !== ( sources[ 0 ]?.text ?? "" ) );
	const keywordId                 = useId();
	const preview                   = review.previewLookupKeyword( draft, keyword );
	const requiresMove              = "requiresMove" in preview && preview.requiresMove;
	const moveOwners                =
		"owners" in preview ? preview.owners.filter( ( owner ) => owner.optionId !== preview.optionId ) : [];
	const duplicate                 = "duplicate" in preview && preview.duplicate && !requiresMove;
	const visibleError              = !review.canSaveLookupRule
		? t( "saveRuleRestricted" )
		: "error" in preview
			? t( errorKeys[ preview.error ] )
			: error;
	const savesTo                   = draft.field.settings?.rulesFrom === "list";
	const ruleCanSave               = review.canSaveLookupRule && !( "error" in preview ) && !duplicate;

	const selectSource = ( source: ( typeof sources )[number] ) => {
		setSourceId( source.id );
		setKeyword( source.text );
		setError( "" );
	};

	const editKeyword = ( next: string ) => {
		setKeyword( next );
		setError( "" );
	};

	const save = () => {
		if ( !ruleCanSave ) {
			return;
		}
		const message = review.saveLookupKeyword( draft, keyword, requiresMove );
		if ( message ) {
			setError( message );
			return;
		}
		onClose();
	};

	return (
		<Modal
			title    ={ t( "saveRuleTitle" ) }
			opener   ={ draft.opener }
			onClose  ={ onClose }
			className={ styles.dialog }
			footer   ={
				<div className={ styles.actions }>
					<button type="button" onClick={ onClose }>
						{ t( "saveRuleNotNow" ) }
					</button>
					<button
						type     ="button"
						className={ styles.primary }
						data-tour="save-rule"
						disabled ={ !ruleCanSave }
						onClick  ={ save }
					>
						{ requiresMove ? t( "saveRuleMoveAction" ) : t( "saveRuleSave" ) }
					</button>
				</div>
			}
		>
			{ sources.length > 1 && (
				<fieldset className={ styles.sources }>
					<legend>{ t( "saveRuleSource" ) }</legend>
					{ sources.map( ( source ) => (
						<label key={ source.id }>
							<input
								type    ="radio"
								name    ={ `${ keywordId }-source` }
								value   ={ source.id }
								checked ={ source.id === selectedSource?.id }
								onChange={ () => selectSource( source ) }
							/>
							<span>{ source.label }</span>
						</label>
					) ) }
				</fieldset>
			) }
			<label className={ styles.keyword } htmlFor={ keywordId }>
				{ t( "saveRuleKeyword" ) }
				<input
					id          ={ keywordId }
					data-modal-focus
					value       ={ keyword }
					autoComplete="off"
					onChange    ={ ( event ) => editKeyword( event.target.value ) }
				/>
			</label>
			<div className={ styles.value }>
				<strong>{ t( "saveRuleValue" ) }</strong>
				<span>{ draft.optionLabel }</span>
			</div>
			<p className={ styles.destination }>
				{ savesTo
					? t( "saveRuleShared", { list: draft.lookup.name, count: draft.sharedCount } )
					: t( "saveRuleField" ) }
			</p>
			{ requiresMove && (
				<p className={ styles.move } role="status">
					{ t( "saveRuleMove", {
						keyword: keyword.trim(),
						value: moveOwners.map( ( owner ) => owner.label ).join( ", " ),
						target: draft.optionLabel,
					} ) }
				</p>
			) }
			{ duplicate && (
				<p role="status" className={ styles.matches }>
					{ t( "saveRuleDuplicate" ) }
				</p>
			) }
			{ visibleError && (
				<p className={ styles.error } role="alert">
					{ visibleError }
				</p>
			) }
			<p className={ styles.matches }>
				{ t( "saveRuleMatches", { sources: draft.sources.map( ( source ) => source.label ).join( ", " ) } ) }
			</p>
		</Modal>
	);
}
