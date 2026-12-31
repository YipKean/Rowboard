"use client";

import { Button } from "@/components/ui/button/Button";
import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import type { FieldType, ImportedDatasetSnapshot, SnapshotReplaceResult } from "@/lib/datasets/contracts";
import { unresolvedReplacementReferences } from "@/lib/datasets/replacement";
import { pageWorkspaceScope } from "@/lib/session/workspaceScope";
import {
	candidateFromJsonProperty,
	compileImportSnapshot,
	ImportDataError,
	inspectJsonText,
	MAX_IMPORT_BYTES,
	type ImportCandidate,
	type ImportSnapshot,
	type JsonInspection,
} from "./model";
import { prepareSnapshotReplacement } from "./replacement";
import { candidateFromSqliteBytes, inspectSqliteBytes } from "./sqlite";
import ReplacementImpactSummary from "./ReplacementImpactSummary";
import styles from "./imports.module.css";

type Props = {
	ready: boolean;
	loadFailed: boolean;
	/** Null until workspace upload availability can be confirmed. */
	uploads?: boolean | null;
	onImport: ( snapshot: ImportSnapshot, visibleFieldIds: string[], uploadApproved: boolean ) => Promise<void>;
	replacementSnapshot: ImportSnapshot | null;
	replacementReferences: Record<string, string[]>;
	replacementItems: string[];
	annotatedRecordIds: string[];
	replacementReady: boolean;
	onReplacementModeChange: ( active: boolean ) => void;
	onReplace: (
		expected: ImportedDatasetSnapshot,
		snapshot: ImportedDatasetSnapshot,
		previewUnmatchedCount: number
	) => Promise<SnapshotReplaceResult>;
};

const previewRows = 5;

function fileLabel( name: string ) {
	return name.replace( /\.[^.]+$/, "" );
}

function newImportId() {
	const id = crypto.randomUUID?.() ?? crypto.getRandomValues( new Uint32Array( 4 ) ).join( "-" );
	return `import-${ id }`;
}

function previewValue( value: unknown ) {
	if ( value === null || value === undefined ) {
		return "—";
	}
	if ( typeof value === "object" ) {
		return JSON.stringify( value );
	}
	return String( value );
}

function _descriptionKey( replacementMode: boolean, uploads: boolean | null ) {
	if ( replacementMode ) {
		return "replacementDescription";
	}
	if ( uploads ) {
		return "workspaceDescription";
	}
	const { kind } = pageWorkspaceScope();
	if ( kind === "account" ) {
		return uploads === null ? "uploadUnavailableDescription" : "accountDescription";
	}
	// Where accounts are on, people may expect an import to be theirs alone.
	return kind === "device" ? "description" : "sharedBrowserDescription";
}

function _replacementSuccessKey( result: SnapshotReplaceResult ) {
	if ( result === "replacedWorkspaceCacheFailed" ) {
		return result;
	}
	if ( result === "replacedWorkspace" ) {
		return "replacementSucceededWorkspace";
	}
	return "replacementSucceeded";
}

export default function ImportDatasetWizard( {
	ready,
	loadFailed,
	uploads = null,
	onImport,
	replacementSnapshot: selectedSnapshot,
	replacementReferences,
	replacementItems,
	annotatedRecordIds,
	replacementReady,
	onReplacementModeChange,
	onReplace,
}: Props ) {
	const t                                                  = useTranslations( "dashboard.imports" );
	const typeOptions: { value: FieldType; label: string }[] = [
		{ value: "text", label: t( "textType" ) },
		{ value: "number", label: t( "numberType" ) },
		{ value: "boolean", label: t( "booleanType" ) },
		{ value: "date", label: t( "dateType" ) },
	];
	const [ jsonInspection, setJsonInspection ]              = useState<JsonInspection | null>( null );
	const [ sqliteBytes, setSqliteBytes ]                    = useState<Uint8Array | null>( null );
	const [ sqliteTables, setSqliteTables ]                  = useState<string[]>( [] );
	const [ candidate, setCandidate ]                        = useState<ImportCandidate | null>( null );
	const [ selectedArray, setSelectedArray ]                = useState( "" );
	const [ selectedTable, setSelectedTable ]                = useState( "" );
	const [ types, setTypes ]                                = useState<Record<string, FieldType>>( {} );
	const [ visibleIds, setVisibleIds ]                      = useState<string[]>( [] );
	const [ label, setLabel ]                                = useState( "" );
	const [ fileBaseName, setFileBaseName ]                  = useState( "" );
	const [ error, setError ]                                = useState<
		| ImportDataError["code"]
		| Exclude<SnapshotReplaceResult, "replaced" | "replacedWorkspace" | "replacedWorkspaceCacheFailed">
		| ""
	>( "" );
	const [ errorDetail, setErrorDetail ]                    = useState( "" );
	// Preserve the destination the user saw when they chose this file.
	const [ chosenUploads, setChosenUploads ]                = useState<boolean | null | undefined>( undefined );
	const importUploads                                      = chosenUploads === undefined ? uploads : chosenUploads;
	const [ loading, setLoading ]                            = useState( false );
	const [ saving, setSaving ]                              = useState( false );
	// A background refresh must not change the revision under an open impact review.
	const [ replacementBase, setReplacementBase ]            = useState<ImportSnapshot | null>( null );
	const replacementMode                                    = replacementBase !== null;
	const replacementSnapshot                                = replacementBase ?? selectedSnapshot;
	const [ reviewingReplacement, setReviewingReplacement ]  = useState( false );
	const [ fieldMappings, setFieldMappings ]                = useState<Record<string, string>>( {} );
	const [ matchFieldId, setMatchFieldId ]                  = useState( "" );
	const [ success, setSuccess ]                            = useState<
		"replacementSucceeded" | "replacementSucceededWorkspace" | "replacedWorkspaceCacheFailed" | null
	>( null );
	const fileInputRef                                       = useRef<HTMLInputElement>( null );
	const replaceButtonRef                                   = useRef<HTMLButtonElement>( null );
	// A chosen file until it is imported. After a replacement its source list stays, already used.
	useUnsavedEditor( loading || !!candidate || ( !success && ( !!jsonInspection || !!sqliteBytes ) ) );

	function clearSelectedFile() {
		setChosenUploads( undefined );
		setCandidate( null );
		setJsonInspection( null );
		setSqliteBytes( null );
		setSqliteTables( [] );
		setSelectedArray( "" );
		setSelectedTable( "" );
		setReviewingReplacement( false );
		setFieldMappings( {} );
		setMatchFieldId( "" );
	}

	function setCandidateState( next: ImportCandidate ) {
		setCandidate( next );
		setTypes( Object.fromEntries( next.fields.map( ( field ) => [ field.id, field.type ] ) ) );
		setVisibleIds(
			next.fields
				.filter( ( field ) => !field.detailOnly )
				.slice( 0, 4 )
				.map( ( field ) => field.id )
		);
		setLabel( next.label );
		setError( "" );
		setErrorDetail( "" );
		setReviewingReplacement( false );
		setFieldMappings( {} );
		setMatchFieldId( "" );
	}

	function showError( failure: unknown ) {
		if ( failure instanceof ImportDataError ) {
			setError( failure.code );
			setErrorDetail( failure.message );
		} else {
			setError( "readFailed" );
			setErrorDetail( "" );
		}
	}

	async function chooseFile( file: File | undefined ) {
		if ( !file ) {
			return;
		}
		setError( "" );
		setSuccess( null );
		clearSelectedFile();
		setChosenUploads( uploads );
		setLoading( true );
		try {
			if ( file.size > MAX_IMPORT_BYTES ) {
				throw new ImportDataError( "fileTooLarge" );
			}
			const filename = fileLabel( file.name ) || t( "importedDataset" );
			setFileBaseName( filename );
			if ( !replacementMode ) {
				setLabel( filename );
			}
			if ( file.name.toLocaleLowerCase().endsWith( ".json" ) ) {
				const inspection = inspectJsonText( await file.text(), filename );
				if ( inspection.kind === "root-array" ) {
					setCandidateState( inspection.candidate );
				} else {
					setJsonInspection( inspection );
				}
				return;
			}
			if ( /\.(?:db|sqlite|sqlite3)$/i.test( file.name ) ) {
				const bytes  = new Uint8Array( await file.arrayBuffer() );
				const tables = await inspectSqliteBytes( bytes );
				setSqliteBytes( bytes );
				setSqliteTables( tables );
				return;
			}
			throw new ImportDataError( "unsupportedFile" );
		} catch ( failure ) {
			showError( failure );
		} finally {
			setLoading( false );
		}
	}

	function chooseJsonArray( key: string ) {
		if ( !jsonInspection || jsonInspection.kind !== "array-properties" ) {
			return;
		}
		setSelectedArray( key );
		try {
			setCandidateState(
				candidateFromJsonProperty( jsonInspection, key, fileBaseName || t( "importedDataset" ) )
			);
		} catch ( failure ) {
			setCandidate( null );
			showError( failure );
		}
	}

	async function chooseSqliteTable( table: string ) {
		if ( loading || saving ) {
			return;
		}
		setSelectedTable( table );
		if ( !sqliteBytes ) {
			return;
		}
		setLoading( true );
		try {
			setCandidateState(
				await candidateFromSqliteBytes( sqliteBytes, table, fileBaseName || t( "importedDataset" ) )
			);
		} catch ( failure ) {
			setCandidate( null );
			showError( failure );
		} finally {
			setLoading( false );
		}
	}

	async function confirmImport() {
		if ( replacementMode || !candidate || !ready || saving ) {
			return;
		}
		setSaving( true );
		setError( "" );
		try {
			const snapshot = compileImportSnapshot( candidate, {
				id: newImportId(),
				label,
				types,
				visibleFieldIds: visibleIds,
			} );
			await onImport( snapshot, visibleIds, importUploads === true );
		} catch ( failure ) {
			if ( failure instanceof ImportDataError ) {
				showError( failure );
			} else {
				setError( "storageWriteFailed" );
			}
		} finally {
			setSaving( false );
		}
	}

	function startReplacement() {
		if ( !replacementSnapshot || !replacementReady || loading || saving ) {
			return;
		}
		setReplacementBase( replacementSnapshot );
		setSuccess( null );
		setError( "" );
		clearSelectedFile();
		setFileBaseName( replacementSnapshot.dataset.label );
		setLabel( replacementSnapshot.dataset.label );
		onReplacementModeChange( true );
		window.requestAnimationFrame( () => fileInputRef.current?.focus( { preventScroll: true } ) );
	}

	function cancelReplacement() {
		if ( loading || saving ) {
			return;
		}
		setReplacementBase( null );
		clearSelectedFile();
		setError( "" );
		setSuccess( null );
		onReplacementModeChange( false );
		window.requestAnimationFrame( () => replaceButtonRef.current?.focus( { preventScroll: true } ) );
	}

	const preparation           = useMemo( () => {
		if ( !replacementMode || !replacementSnapshot || !candidate ) {
			return { value: null, error: "" as const, detail: "" };
		}
		try {
			return {
				value: prepareSnapshotReplacement( replacementSnapshot, candidate, {
					types,
					visibleFieldIds: visibleIds,
					fieldMappings,
					matchFieldId: matchFieldId || undefined,
					annotatedRecordIds,
				} ),
				error: "" as const,
				detail: "",
			};
		} catch ( failure ) {
			return {
				value: null,
				error: failure instanceof ImportDataError ? failure.code : ( "readFailed" as const ),
				detail: failure instanceof Error ? failure.message : "",
			};
		}
	}, [
		replacementMode,
		replacementSnapshot,
		candidate,
		types,
		visibleIds,
		fieldMappings,
		matchFieldId,
		annotatedRecordIds,
	] );
	const preparedReplacement   = preparation.value;
	const previewUnmatchedCount = preparedReplacement?.unmatchedAnnotatedRecordCount ?? 0;

	async function confirmReplacement() {
		if ( !replacementSnapshot || !preparedReplacement || !replacementReady || saving ) {
			return;
		}
		setSaving( true );
		setError( "" );
		try {
			const result = await onReplace(
				replacementSnapshot,
				preparedReplacement.snapshot,
				previewUnmatchedCount
			);
			if (
				result === "replaced" ||
				result === "replacedWorkspace" ||
				result === "replacedWorkspaceCacheFailed"
			) {
				setReplacementBase( null );
				setReviewingReplacement( false );
				setCandidate( null );
				setSuccess( _replacementSuccessKey( result ) );
				onReplacementModeChange( false );
				window.requestAnimationFrame( () => replaceButtonRef.current?.focus( { preventScroll: true } ) );
			} else {
				setError( result );
			}
		} catch ( failure ) {
			showError( failure );
		} finally {
			setSaving( false );
		}
	}

	function reviewReplacement() {
		if ( !preparedReplacement ) {
			setError( preparation.error || "invalidRows" );
			setErrorDetail( preparation.detail );
			return;
		}
		setError( "" );
		setReviewingReplacement( true );
	}

	const selectableFields = candidate?.fields.filter( ( field ) => !field.detailOnly ) ?? [];
	const selectedFields   = selectableFields.filter( ( field ) => visibleIds.includes( field.id ) );
	const unresolvedFields =
		replacementSnapshot && preparedReplacement
			? unresolvedReplacementReferences(
					replacementSnapshot.dataset.fields,
					preparedReplacement.snapshot.dataset.fields,
					replacementReferences
				)
			: [];
	const messageCode      = error || ( reviewingReplacement && preparation.error ) || "";
	const messageDetail    = error ? errorDetail : preparation.detail;
	let message            = "";
	if ( messageCode ) {
		message =
			messageCode === "invalidFieldType" ? t( messageCode, { field: messageDetail } ) : t( messageCode );
	}

	function mapReplacementField( id: string, value: string ) {
		setFieldMappings( ( previous ) => ( { ...previous, [ id ]: value } ) );
		setError( "" );
	}

	function continueImport() {
		if ( replacementMode ) {
			reviewReplacement();
			return;
		}
		void confirmImport();
	}

	function primaryActionLabel() {
		if ( replacementMode ) {
			return t( "reviewReplacement" );
		}
		if ( saving ) {
			return t( "saving" );
		}
		return t( "confirm" );
	}

	return (
		<section
			className ={ styles.importPanel }
			aria-label={
				replacementMode
					? t( "replacementTitle", { dataset: replacementSnapshot?.dataset.label ?? "" } )
					: t( "title" )
			}
		>
			<h3>
				{ replacementMode
					? t( "replacementTitle", { dataset: replacementSnapshot?.dataset.label ?? "" } )
					: t( "title" ) }
			</h3>
			<p>{ t( _descriptionKey( replacementMode, importUploads ) ) }</p>
			{ replacementSnapshot && !replacementMode && (
				<Button
					ref      ={ replaceButtonRef }
					type     ="button"
					className={ styles.startAction }
					disabled ={ !replacementReady || loading || saving }
					onClick  ={ startReplacement }
				>
					{ t( "replaceSnapshot" ) }
				</Button>
			) }
			{ replacementMode && (
				<Button
					type     ="button"
					className={ styles.startAction }
					disabled ={ loading || saving }
					onClick  ={ cancelReplacement }
				>
					{ t( "cancelReplacement" ) }
				</Button>
			) }
			{ replacementSnapshot && !replacementReady && !replacementMode && (
				<p role="status">{ t( "replacementUnavailable" ) }</p>
			) }
			{ success && <p role="status">{ t( success ) }</p> }
			{ loadFailed && (
				<p className={ styles.error } role="alert">
					{ t( "storageReadFailed" ) }
				</p>
			) }
			<label className={ styles.fileLabel }>
				{ t( "chooseFile" ) }
				<input
					ref     ={ fileInputRef }
					type    ="file"
					accept  =".json,.db,.sqlite,.sqlite3,application/json,application/vnd.sqlite3"
					disabled={ !ready || loading || saving }
					onChange={ ( event ) => {
						const file                = event.currentTarget.files?.[ 0 ];
						event.currentTarget.value = "";
						void chooseFile( file );
					} }
				/>
			</label>
			{ !ready && !loadFailed && <p role="status">{ t( "loadingSnapshots" ) }</p> }
			{ loading && <p role="status">{ t( "reading" ) }</p> }
			{ jsonInspection?.kind === "array-properties" && (
				<SingleChoiceDropdown
					label      ={ t( "jsonArray" ) }
					value      ={ selectedArray }
					placeholder={ t( "chooseArrayOption" ) }
					options    ={ jsonInspection.properties.map( ( item ) => ( {
						value: item.key,
						label: `${ item.key } (${ item.count })`,
					} ) ) }
					disabled   ={ loading || saving }
					onChange   ={ chooseJsonArray }
				/>
			) }
			{ sqliteTables.length > 0 && (
				<SingleChoiceDropdown
					label      ={ t( "sqliteTable" ) }
					value      ={ selectedTable }
					placeholder={ t( "chooseTable" ) }
					options    ={ sqliteTables.map( ( table ) => ( { value: table, label: table } ) ) }
					disabled   ={ loading || saving }
					onChange   ={ ( table ) => void chooseSqliteTable( table ) }
				/>
			) }
			{ candidate && (
				<div className={ styles.preview }>
					{ !replacementMode && (
						<label className={ styles.datasetLabel }>
							{ t( "datasetName" ) }
							<input
								value    ={ label }
								maxLength={ 160 }
								disabled ={ loading || saving }
								onChange ={ ( event ) => setLabel( event.target.value ) }
							/>
						</label>
					) }
					<p className={ styles.count }>{ t( "rowCount", { count: candidate.records.length } ) }</p>
					{ candidate.fields.some(
						( field ) => field.detailOnly && field.id !== "import_record_id"
					) && <p>{ t( "nestedDetails" ) }</p> }
					<div className={ styles.fieldList }>
						{ selectableFields.map( ( field ) => (
							<div className={ styles.fieldSettings } key={ field.id }>
								<label className={ styles.visibleField }>
									<input
										type    ="checkbox"
										checked ={ visibleIds.includes( field.id ) }
										disabled={ loading || saving }
										onChange={ ( event ) => {
											setVisibleIds( ( previous ) =>
												event.target.checked
													? [ ...previous, field.id ]
													: previous.filter( ( id ) => id !== field.id )
											);
											setError( "" );
										} }
									/>
									<span>{ t( "showField", { field: field.label } ) }</span>
								</label>
								<SingleChoiceDropdown
									label   ={ t( "fieldType", { field: field.label } ) }
									value   ={ types[ field.id ] ?? field.type }
									options ={ typeOptions }
									disabled={ loading || saving }
									onChange={ ( value ) => {
										setTypes( ( previous ) => ( {
											...previous,
											[ field.id ]: value as FieldType,
										} ) );
										setError( "" );
										setErrorDetail( "" );
									} }
								/>
							</div>
						) ) }
					</div>
					{ selectedFields.length > 0 && (
						<div className={ styles.previewTableWrap }>
							<table className={ styles.previewTable }>
								<caption>
									{ t( "previewCaption", {
										count: Math.min( previewRows, candidate.records.length ),
									} ) }
								</caption>
								<thead>
									<tr>
										{ selectedFields.map( ( field ) => (
											<th key={ field.id } scope="col">
												{ field.label }
											</th>
										) ) }
									</tr>
								</thead>
								<tbody>
									{ candidate.records.slice( 0, previewRows ).map( ( record, rowIndex ) => (
										<tr key={ rowIndex }>
											{ selectedFields.map( ( field ) => (
												<td key={ field.id }>
													{ previewValue( record[ field.sourceKey ] ) }
												</td>
											) ) }
										</tr>
									) ) }
								</tbody>
							</table>
						</div>
					) }
					{ replacementMode && reviewingReplacement ? (
						<div className={ styles.impactReview }>
							<ReplacementImpactSummary
								preparedReplacement  ={ preparedReplacement }
								replacementItems     ={ replacementItems }
								replacementReferences={ replacementReferences }
								saving               ={ saving }
								onMapField           ={ mapReplacementField }
							/>
							<SingleChoiceDropdown
								label   ={ t( "matchRecordsBy" ) }
								value   ={ matchFieldId }
								options ={ [
									{ value: "", label: t( "noRecordKey" ) },
									...( preparedReplacement?.matchKeys ?? [] ).map( ( key ) => ( {
										value: key.candidateFieldId,
										label: key.label,
									} ) ),
								] }
								disabled={ saving }
								onChange={ ( value ) => {
									setMatchFieldId( value );
									setError( "" );
								} }
							/>
							{ preparedReplacement && (
								<p>
									{ t( "matchedRecords", { count: preparedReplacement.matchedRecordCount } ) }
								</p>
							) }
							{ preparedReplacement && (
								<p>{ t( "unmatchedAnnotatedRecords", { count: previewUnmatchedCount } ) }</p>
							) }
							{ unresolvedFields.length > 0 && (
								<p className={ styles.error } role="alert">
									{ t( "replacementConflict" ) }
								</p>
							) }
							<div className={ styles.impactActions }>
								<Button
									type    ="button"
									disabled={ saving }
									onClick ={ () => setReviewingReplacement( false ) }
								>
									{ t( "backToPreview" ) }
								</Button>
								<Button
									variant  ="primary"
									type     ="button"
									aria-busy={ saving }
									className={ styles.endAction }
									disabled ={
										!ready ||
										loading ||
										saving ||
										!replacementReady ||
										!preparedReplacement ||
										unresolvedFields.length > 0
									}
									onClick  ={ () => void confirmReplacement() }
								>
									{ saving ? t( "saving" ) : t( "replaceSnapshot" ) }
								</Button>
							</div>
						</div>
					) : (
						<Button
							variant  ="primary"
							type     ="button"
							aria-busy={ saving }
							className={ styles.endAction }
							disabled ={ !ready || saving || loading }
							onClick  ={ continueImport }
						>
							{ primaryActionLabel() }
						</Button>
					) }
				</div>
			) }
			{ message && (
				<p className={ styles.error } role="alert">
					{ message }
				</p>
			) }
		</section>
	);
}
