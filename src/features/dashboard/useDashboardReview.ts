"use client";

import { useLookupRule } from "./review/controllers/useLookupRule";
export type { LookupRuleDraft } from "./review/controllers/useLookupRule";
import { useRefusedEdits } from "./review/controllers/useRefusedEdits";
import { useReviewSync, type ReviewMessage } from "./review/controllers/useReviewSync";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DatasetDefinition, DatasetRecord } from "@/lib/datasets/contracts";
import { parseLookupListJson } from "@/lib/review/lookupListJson";
import type { LookupDefinition, LookupEdit } from "@/lib/review/types";
import {
	prepareReviewField,
	addAndAssignLookupOption,
	deleteReviewField,
	lookupUsageFields,
	lookupValueUseCount,
	removeLookupValues,
} from "./review/model/reviewMutations";

import {
	MAX_LOOKUP_NAME_LENGTH,
	MAX_LOOKUP_VALUES,
	MAX_LOOKUP_VALUE_LENGTH,
	MAX_USER_LOOKUPS,
	REVIEW_STATUS_KEY,
	type ReviewState,
	type ReviewResolution,
	emptyState,
	serializeState,
	createCachedResolver,
	tupleKey,
	recordIdsWithReviewData,
	lookupFor,
	lookupOptions,
	lookupValueError,
	validateLookupList,
	sameReviewValue,
	normalizeForStorage,
	type ReviewField,
	type ReviewValue,
	type RecordReviewStatus,
} from "./review/model/reviewState";
import { readReviewRaw, restoreReview, writeReviewIfCurrent } from "./review/persistence/reviewStorage";

export { lookupOptions, MAX_LOOKUP_VALUES, MAX_USER_LOOKUPS } from "./review/model/reviewState";
export type { ReviewField, ReviewValue, ReviewStatus, RecordReviewStatus } from "./review/model/reviewState";

export type DashboardReview = ReturnType<typeof useDashboardReview>;

// The list a lookup JSON file describes, or null when it cannot be used.
function _lookupFromJson( id: string, name: string, json: string ): LookupDefinition | null {
	try {
		const { newValues, imported } = parseLookupListJson( json, { id, values: [] } );
		const rules                   = imported.settings.rules;
		const lookup                  = { id, name, values: newValues, ...( rules.length ? { rules } : {} ) };
		return validateLookupList( lookup ) ? lookup : null;
	} catch {
		return null;
	}
}

export function useDashboardReview(
	datasets: DatasetDefinition[],
	restoreReady = true,
	allowLookupRules = false,
	// A demo visitor without an account. The server refuses every save, and that is no problem to report.
	demoVisitor = false
) {
	const t                                 = useTranslations( "review.validation" );
	const describeLookupError               = useCallback(
		( error: NonNullable<ReturnType<typeof lookupValueError>> ) => {
			if ( error === "valueLength" ) {
				return t( error, { max: MAX_LOOKUP_VALUE_LENGTH } );
			}
			if ( error === "valueLimit" ) {
				return t( error, { max: MAX_LOOKUP_VALUES } );
			}
			return t( error );
		},
		[ t ]
	);
	const [ state, setState ]               = useState<ReviewState>( emptyState );
	const [ available, setAvailable ]       = useState( false );
	const [ error, setError ]               = useState<ReviewMessage | null>( null );
	const [ undoSnapshot, setUndoSnapshot ] = useState<ReviewState | null>( null );
	const stateRef                          = useRef( state );
	const undoRef                           = useRef<ReviewState | null>( null );
	const canPersistRef                     = useRef( false );
	const lookupSequenceRef                 = useRef( 0 );
	const datasetsRef                       = useRef( datasets );
	const lastRawRef                        = useRef<string | null>( null );
	useEffect( () => {
		datasetsRef.current = datasets;
	}, [ datasets ] );

	// Loads this browser's copy into state: on opening, or after another tab or device changed it.
	const adoptStored = useCallback( ( message: ReviewMessage | null ) => {
		try {
			const raw             = readReviewRaw();
			const restored        = restoreReview( raw, datasetsRef.current );
			lastRawRef.current    = raw;
			stateRef.current      = restored;
			setState( restored );
			undoRef.current       = null;
			setUndoSnapshot( null );
			canPersistRef.current = true;
			setAvailable( true );
			setError( message );
		} catch {
			canPersistRef.current = false;
			setAvailable( false );
			setError( message === null ? "readFailed" : "syncFailed" );
		}
	}, [] );

	const {
		ready,
		storage,
		refused: serverRefused,
		syncs,
		blockedRef,
		runSync,
	} = useReviewSync( { restoreReady, adoptStored, datasetsRef, canPersistRef, setError } );
	const refused      = serverRefused && !demoVisitor;
	const refusedEdits = useRefusedEdits( {
		ready,
		syncs,
		datasetsRef,
		displayedRawRef: lastRawRef,
		onReplaced: () => adoptStored( null ),
		onRestored: () => {
			adoptStored( null );
			runSync( "push" );
		},
	} );

	// On a new device review data can arrive before its imported dataset. Reveal its
	// fields and assignments together, without publishing an edit or losing Undo.
	useEffect( () => {
		const hidden = stateRef.current.hidden?.fields;
		if ( !hidden?.some( ( field ) => datasets.some( ( dataset ) => dataset.id === field.datasetId ) ) ) {
			return;
		}
		try {
			const restored   = restoreReview( lastRawRef.current, datasets );
			const previous   = undoRef.current && restoreReview( serializeState( undoRef.current ), datasets );
			stateRef.current = restored;
			setState( restored );
			undoRef.current  = previous;
			setUndoSnapshot( previous );
		} catch {
			canPersistRef.current = false;
			setAvailable( false );
			setError( "syncFailed" );
		}
	}, [ datasets ] );

	const update = useCallback(
		( change: ( current: ReviewState ) => ReviewState ) => {
			if ( !ready || !canPersistRef.current ) {
				return false;
			}
			const current    = stateRef.current;
			let raw: string | null;
			try {
				raw = readReviewRaw();
			} catch {
				canPersistRef.current = false;
				setAvailable( false );
				setError( "readFailed" );
				return false;
			}
			if ( raw !== lastRawRef.current ) {
				let persisted: ReviewState;
				try {
					persisted = restoreReview( raw, datasetsRef.current );
				} catch {
					canPersistRef.current = false;
					setAvailable( false );
					setError( "readFailed" );
					return false;
				}
				lastRawRef.current = raw;
				stateRef.current   = persisted;
				setState( persisted );
				undoRef.current    = null;
				setUndoSnapshot( null );
				setError( "stale" );
				return false;
			}
			const changed    = change( current );
			if ( changed === current ) {
				return false;
			}
			const next       = { ...changed, revision: current.revision + 1 };
			try {
				const result       = writeReviewIfCurrent( raw, next );
				if ( !result.written ) {
					adoptStored( "stale" );
					return false;
				}
				lastRawRef.current = result.raw;
			} catch {
				setError( "writeFailed" );
				return false;
			}
			undoRef.current  = current;
			setUndoSnapshot( current );
			stateRef.current = next;
			setState( next );
			setError( blockedRef.current );
			runSync( "push" );
			return true;
		},
		[ ready, runSync, blockedRef, adoptStored ]
	);

	const lookupRule = useLookupRule( {
		state,
		stateRef,
		datasets,
		update,
		allowed: allowLookupRules && ready && available && !refused,
	} );

	// Why a new list or a list being renamed (`exceptId`) cannot take this name, or null.
	const lookupNameError = useCallback(
		( name: string, lookups: LookupDefinition[], exceptId?: string ) => {
			if ( !name ) {
				return t( "lookupName" );
			}
			if ( name.length > MAX_LOOKUP_NAME_LENGTH ) {
				return t( "lookupNameLength", { max: MAX_LOOKUP_NAME_LENGTH } );
			}
			const taken = lookups.some(
				( lookup ) =>
					lookup.id !== exceptId && lookup.name.toLocaleLowerCase() === name.toLocaleLowerCase()
			);
			return taken ? t( "lookupNameDuplicate" ) : null;
		},
		[ t ]
	);

	// Why no list can be created now, or null.
	const newLookupError = useCallback(
		( name: string, lookups: LookupDefinition[] ) => {
			if ( !ready ) {
				return t( "loading" );
			}
			if ( !canPersistRef.current ) {
				return t( "protected" );
			}
			const nameError = lookupNameError( name, lookups );
			if ( nameError ) {
				return nameError;
			}
			return lookups.length >= MAX_USER_LOOKUPS ? t( "maxLists", { max: MAX_USER_LOOKUPS } ) : null;
		},
		[ lookupNameError, ready, t ]
	);

	const newLookupId = useCallback( ( lookups: LookupDefinition[] ) => {
		let id                     = `lookup-${ Date.now().toString( 36 ) }-${ lookupSequenceRef.current.toString( 36 ) }`;
		lookupSequenceRef.current += 1;
		while ( lookups.some( ( lookup ) => lookup.id === id ) ) {
			id                         = `lookup-${ Date.now().toString( 36 ) }-${ lookupSequenceRef.current.toString( 36 ) }`;
			lookupSequenceRef.current += 1;
		}
		return id;
	}, [] );

	const createLookup = useCallback(
		( input: string ) => {
			const name    = input.trim();
			const current = stateRef.current;
			const error   = newLookupError( name, current.lookups );
			if ( error ) {
				return error;
			}
			const id      = newLookupId( current.lookups );
			if ( !update( ( state ) => ( { ...state, lookups: [ ...state.lookups, { id, name, values: [] } ] } ) ) ) {
				return t( "createFailed" );
			}
			return null;
		},
		[ newLookupError, newLookupId, update, t ]
	);

	// Creates a list with the values and Smart Lookup rules of a lookup JSON file.
	const createLookupFromJson = useCallback(
		( input: string, json: string ) => {
			const name    = input.trim();
			const current = stateRef.current;
			const error   = newLookupError( name, current.lookups );
			if ( error ) {
				return error;
			}
			const lookup  = _lookupFromJson( newLookupId( current.lookups ), name, json );
			if ( !lookup ) {
				return t( "lookupJsonInvalid" );
			}
			if ( !update( ( state ) => ( { ...state, lookups: [ ...state.lookups, lookup ] } ) ) ) {
				return t( "createFailed" );
			}
			return null;
		},
		[ newLookupError, newLookupId, update, t ]
	);

	// A list some field still points at stays: removing it would invalidate the field and its annotations.
	const deleteLookup = useCallback(
		( id: string ) => {
			const current = stateRef.current;
			if ( !ready ) {
				return t( "loading" );
			}
			if ( !canPersistRef.current ) {
				return t( "protected" );
			}
			if ( !current.lookups.some( ( lookup ) => lookup.id === id ) ) {
				return t( "lookupMissing" );
			}
			if ( lookupUsageFields( current ).some( ( field ) => field.lookupId === id ) ) {
				return t( "lookupInUse" );
			}
			if (
				!update( ( state ) => ( {
					...state,
					lookups: state.lookups.filter( ( lookup ) => lookup.id !== id ),
				} ) )
			) {
				return t( "deleteListFailed" );
			}
			return null;
		},
		[ ready, update, t ]
	);

	// Records holding any of these values, for the warning before they are removed.
	const countLookupValueUse = useCallback(
		( id: string, labels: string[] ) => lookupValueUseCount( stateRef.current, id, labels ),
		[]
	);

	// Renames a list, removes values (clearing them from records), adds values and sets its
	// Smart Lookup rules in one save. Rules for values the list no longer has are dropped.
	const editLookup = useCallback(
		( opened: LookupDefinition, edit: LookupEdit ) => {
			const id         = opened.id;
			const current    = stateRef.current;
			const lookup     = lookupFor( current.lookups, id );
			const name       = edit.name.trim();
			if ( !ready ) {
				return t( "loading" );
			}
			if ( !canPersistRef.current ) {
				return t( "protected" );
			}
			if ( !lookup ) {
				return t( "lookupMissing" );
			}
			if ( JSON.stringify( opened ) !== JSON.stringify( lookup ) ) {
				return t( "lookupChanged" );
			}
			const nameError  = lookupNameError( name, current.lookups, id );
			if ( nameError ) {
				return nameError;
			}
			const kept       = {
				...lookup,
				values: lookup.values.filter( ( value ) => !edit.removed.includes( value ) ),
			};
			const added      = edit.added
				.split( /\r?\n/ )
				.map( ( item ) => item.trim() )
				.filter( Boolean );
			const valueError = added.length ? lookupValueError( kept, added ) : null;
			if ( valueError ) {
				return describeLookupError( valueError );
			}
			const values     = [ ...kept.values, ...added ];
			const optionIds  = new Set( lookupOptions( { id, name, values } ).map( ( option ) => option.id ) );
			const rules      = edit.rules.filter( ( rule ) => optionIds.has( rule.optionId ) );
			const next       = { id, name, values, ...( rules.length ? { rules } : {} ) };
			if ( !validateLookupList( next ) ) {
				return t( "rulesInvalid" );
			}
			const sameRules  = JSON.stringify( rules ) === JSON.stringify( lookup.rules ?? [] );
			if ( name === lookup.name && !edit.removed.length && !added.length && sameRules ) {
				return null;
			}
			const saved      = update( ( state ) => {
				const removed = removeLookupValues( state, id, edit.removed );
				return { ...removed, lookups: removed.lookups.map( ( item ) => ( item.id === id ? next : item ) ) };
			} );
			return saved ? null : t( "editFailed" );
		},
		[ describeLookupError, lookupNameError, ready, update, t ]
	);

	const createAndAssignOption = useCallback(
		( field: ReviewField, recordId: string, input: string ) => {
			const value      = input.trim();
			if ( !value || !recordId.trim() ) {
				return t( "assignmentRequired" );
			}
			const current    = stateRef.current;
			const definition = current.fields.find(
				( item ) => item.datasetId === field.datasetId && item.id === field.id
			);
			const lookup     = definition?.lookupId && lookupFor( current.lookups, definition.lookupId );
			if ( !lookup || definition?.type !== "lookup" ) {
				return t( "lookupFieldMissing" );
			}
			const error      = lookupValueError( lookup, [ value ] );
			if ( error ) {
				return describeLookupError( error );
			}
			const key        = tupleKey( field.datasetId, recordId, field.id );
			return update( ( state ) => {
				return addAndAssignLookupOption( state, lookup.id, value, key );
			} )
				? null
				: t( "assignmentFailed" );
		},
		[ describeLookupError, update, t ]
	);

	const saveField = useCallback(
		( input: ReviewField ) => {
			const current = stateRef.current;
			if ( !ready ) {
				return t( "loading" );
			}
			if ( !canPersistRef.current ) {
				return t( "protected" );
			}
			const result  = prepareReviewField( current, input, datasetsRef.current );
			if ( result.error ) {
				return t( result.error );
			}
			if ( result.fields === current.fields ) {
				return null;
			}
			if ( !update( ( state ) => ( { ...state, fields: result.fields } ) ) ) {
				return t( "fieldWriteFailed" );
			}
			return null;
		},
		[ ready, update, t ]
	);

	const removeField = useCallback(
		( field: ReviewField ) => {
			const current = stateRef.current;
			if ( !current.fields.some( ( item ) => item.datasetId === field.datasetId && item.id === field.id ) ) {
				return t( "fieldMissing" );
			}
			return update( ( state ) => deleteReviewField( state, field ) ) ? null : t( "fieldDeleteFailed" );
		},
		[ update, t ]
	);

	const getReviewStatus = useCallback(
		( datasetId: string, recordId: string ): RecordReviewStatus | undefined =>
			stateRef.current.recordStatuses[ tupleKey( datasetId, recordId, REVIEW_STATUS_KEY ) ],
		[]
	);

	const setReviewStatus = useCallback(
		( datasetId: string, recordId: string, status?: RecordReviewStatus ) => {
			if ( !recordId.trim() || !datasetsRef.current.some( ( dataset ) => dataset.id === datasetId ) ) {
				return;
			}
			const key = tupleKey( datasetId, recordId, REVIEW_STATUS_KEY );
			update( ( state ) => {
				if ( state.recordStatuses[ key ] === status ) {
					return state;
				}
				const recordStatuses = { ...state.recordStatuses };
				if ( status ) {
					recordStatuses[ key ] = status;
				} else {
					delete recordStatuses[ key ];
				}
				return { ...state, recordStatuses };
			} );
		},
		[ update ]
	);

	const canUndo = undoSnapshot !== null;
	const undo    = useCallback( () => {
		const previous   = undoRef.current;
		if ( !previous || !ready || !canPersistRef.current ) {
			return;
		}
		const current    = stateRef.current;
		const next       = { ...previous, revision: current.revision + 1 };
		try {
			const result       = writeReviewIfCurrent( lastRawRef.current, next );
			if ( !result.written ) {
				setError( "stale" );
				return;
			}
			lastRawRef.current = result.raw;
		} catch {
			setError( "writeFailed" );
			return;
		}
		stateRef.current = next;
		setState( next );
		undoRef.current  = null;
		setUndoSnapshot( null );
		setError( blockedRef.current );
		runSync( "push" );
	}, [ ready, runSync, blockedRef ] );

	const [ cachedResolve ] = useState( () => createCachedResolver() );
	const resolve           = useCallback(
		( field: ReviewField, recordId: string, record: DatasetRecord ): ReviewResolution =>
			cachedResolve( stateRef.current, field, recordId, record ),
		[ cachedResolve ]
	);

	const saveValue = useCallback(
		( field: ReviewField, recordId: string, value: ReviewValue, status: "manual" | "confirmed" ) => {
			const current       = stateRef.current;
			const currentField  = current.fields.find(
				( item ) => item.id === field.id && item.datasetId === field.datasetId
			);
			if ( !currentField || !recordId ) {
				return false;
			}
			const storedValue   = normalizeForStorage( currentField, value, current.lookups );
			if ( storedValue === undefined ) {
				return false;
			}
			const key           = tupleKey( field.datasetId, recordId, field.id );
			let alreadyAssigned = false;
			const saved         = update( ( state ) => {
				const previous    = state.annotations[ key ];
				if ( previous?.status === status && sameReviewValue( previous.value, storedValue ) ) {
					alreadyAssigned = true;
					return state;
				}
				// An automatic value needs a saved empty override to clear it.
				const automatic   = currentField.settings?.enabled || !!currentField.parseFrom;
				if ( !previous && storedValue === null && !automatic ) {
					return state;
				}
				const annotations = { ...state.annotations, [ key ]: { value: storedValue, status } };
				const dismissals  = { ...state.dismissals };
				delete dismissals[ key ];
				return { ...state, annotations, dismissals };
			} );
			return saved || alreadyAssigned;
		},
		[ update ]
	);

	const assign = useCallback(
		( field: ReviewField, recordId: string, value: ReviewValue ) =>
			saveValue( field, recordId, value, "manual" ),
		[ saveValue ]
	);

	const confirm = useCallback(
		( field: ReviewField, recordId: string, value: ReviewValue ) =>
			saveValue( field, recordId, value, "confirmed" ),
		[ saveValue ]
	);

	const dismiss = useCallback(
		( field: ReviewField, recordId: string, fingerprint: string ) => {
			if ( !/^match-[a-f0-9]{16}$/.test( fingerprint ) || !recordId ) {
				return;
			}
			const current = stateRef.current;
			if (
				!current.fields.some(
					( item ) =>
						item.id === field.id && item.datasetId === field.datasetId && item.type === "lookup"
				)
			) {
				return;
			}
			const key     = tupleKey( field.datasetId, recordId, field.id );
			update( ( state ) =>
				state.dismissals[ key ] === fingerprint
					? state
					: { ...state, dismissals: { ...state.dismissals, [ key ]: fingerprint } }
			);
		},
		[ update ]
	);

	const reset = useCallback(
		( field: ReviewField, recordId: string ) => {
			if ( !recordId ) {
				return;
			}
			const key = tupleKey( field.datasetId, recordId, field.id );
			update( ( current ) => {
				if ( !Object.hasOwn( current.annotations, key ) && !Object.hasOwn( current.dismissals, key ) ) {
					return current;
				}
				const annotations = { ...current.annotations };
				const dismissals  = { ...current.dismissals };
				delete annotations[ key ];
				delete dismissals[ key ];
				return { ...current, annotations, dismissals };
			} );
		},
		[ update ]
	);

	return {
		...lookupRule,
		ready,
		available,
		storage,
		// The server refused this session or role on the last sync.
		refused,
		// Edits the server refused for what they are, such as their size.
		refusedEdits,
		error: error && !( demoVisitor && error === "syncSignedOut" ) ? t( error ) : "",
		lookups: state.lookups,
		fields: state.fields,
		lookupUsageFields: lookupUsageFields( state ),
		revision: state.revision,
		recordIdsWithReviewData: ( datasetId: string ) => recordIdsWithReviewData( stateRef.current, datasetId ),
		createLookup,
		createLookupFromJson,
		deleteLookup,
		editLookup,
		countLookupValueUse,
		createAndAssignOption,
		saveField,
		removeField,
		getReviewStatus,
		setReviewStatus,
		canUndo,
		undo,
		resolve,
		assign,
		confirm,
		dismiss,
		reset,
	};
}
