"use client";

import { useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import type { DatasetDefinition, DatasetRecord } from "@/lib/datasets/contracts";
import type { LookupDefinition } from "@/lib/review/types";
import { scopeIsCurrent } from "@/lib/session/workspaceScope";
import { addLookupKeyword, lookupUsageFields, previewAddLookupKeyword } from "../model/reviewMutations";
import { lookupFor, sourceValue, type ReviewField, type ReviewState } from "../model/reviewState";

export type LookupRuleDraft = {
	field: ReviewField;
	lookup: LookupDefinition;
	optionLabel: string;
	sources: { id: string; label: string; text: string }[];
	opener: HTMLElement;
	sharedCount: number;
	picked: ReviewState;
};

type Options = {
	state: ReviewState;
	stateRef: RefObject<ReviewState>;
	datasets: DatasetDefinition[];
	allowed: boolean;
	update: ( change: ( current: ReviewState ) => ReviewState ) => boolean;
};

// The pick may remove its row from a filtered table. Keep the follow-up at dashboard scope.
export function useLookupRule( { state, stateRef, datasets, allowed, update }: Options ) {
	const t                           = useTranslations( "review.validation" );
	const cell                        = useTranslations( "review.cell" );
	const [ ruleDraft, setRuleDraft ] = useState<LookupRuleDraft | null>( null );
	const [ notice, setNotice ]       = useState<{ saved: ReviewState; text: string } | null>( null );

	function lookupRuleSources( field: ReviewField, recordId: string, record: DatasetRecord ) {
		const dataset = datasets.find( ( item ) => item.id === field.datasetId );
		return ( field.settings?.sourceFieldIds ?? [] ).map( ( id ) => {
			const source =
				dataset?.fields.find( ( item ) => item.id === id ) ??
				state.fields.find( ( item ) => item.datasetId === field.datasetId && item.id === id );
			return {
				id,
				label: source?.label ?? id,
				text: String( sourceValue( state, field.datasetId, recordId, record, id ) ).trim(),
			};
		} );
	}

	function openLookupRule(
		field: ReviewField,
		recordId: string,
		optionLabel: string,
		record: DatasetRecord,
		opener: HTMLElement
	) {
		// Create and assign has already added the new value to the current list.
		const picked      = stateRef.current;
		const lookup      = field.lookupId && lookupFor( picked.lookups, field.lookupId );
		if ( !allowed || !lookup || !field.settings?.enabled || !scopeIsCurrent() ) {
			return;
		}
		const sources     = lookupRuleSources( field, recordId, record );
		if ( !sources.some( ( source ) => source.text ) ) {
			return;
		}
		const sharedCount = lookupUsageFields( picked ).filter(
			( item ) =>
				item.lookupId === lookup.id && item.settings?.enabled && item.settings.rulesFrom === "list"
		).length;
		setRuleDraft( { field, lookup, optionLabel, sources, opener, sharedCount, picked } );
	}

	function previewLookupKeyword( draft: LookupRuleDraft, keyword: string ) {
		return previewAddLookupKeyword( state, draft.field, draft.lookup, draft.optionLabel, keyword );
	}

	function saveLookupKeyword( draft: LookupRuleDraft, keyword: string, moveExisting: boolean ) {
		if ( !allowed || !scopeIsCurrent() ) {
			return t( "protected" );
		}
		// A sync can change the pick or another source without changing the field or list.
		if ( draft !== ruleDraft || draft.picked !== stateRef.current ) {
			return t( "stale" );
		}
		const result = addLookupKeyword(
			stateRef.current,
			draft.field,
			draft.lookup,
			draft.optionLabel,
			keyword,
			{ moveExisting }
		);
		if ( "error" in result ) {
			return t( "rulesInvalid" );
		}
		if ( result.state === draft.picked ) {
			return null;
		}
		if ( !update( ( current ) => ( current === draft.picked ? result.state : current ) ) ) {
			return t( "editFailed" );
		}
		setNotice( {
			saved: stateRef.current,
			text: cell( "saveRuleSaved", { value: draft.optionLabel, keyword: keyword.trim() } ),
		} );
		return null;
	}

	return {
		ruleDraft,
		closeLookupRule: () => setRuleDraft( null ),
		lookupRuleNotice: notice?.saved === state ? notice.text : "",
		canSaveLookupRule: allowed,
		lookupRuleSources,
		openLookupRule,
		previewLookupKeyword,
		saveLookupKeyword,
	};
}
