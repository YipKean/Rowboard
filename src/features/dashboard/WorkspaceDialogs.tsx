"use client";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { Button } from "@/components/ui/button/Button";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import SingleChoiceDropdown, { type SingleChoiceOption } from "@/components/dropdown/SingleChoiceDropdown";
import SearchableDropdown from "@/components/dropdown/SearchableDropdown";
import { Modal } from "@/components/ui/dialog/Modal";
import { SAVED_RECORD_HOURS, type SourceConnections } from "@/lib/datasets/contracts";
import { countViewItems } from "./model/viewCounts";
import type { ViewPickerItem } from "@/components/view-picker/viewSelection";
import { APP_VERSION, ROWBOARD_UPSTREAM_URL } from "@/lib/version/version";
import NumberSetting from "./NumberSetting";
import RememberedSources from "./RememberedSources";
import SettingsSection from "./SettingsSection";
import styles from "./dashboard.module.css";

// Zone ids are stored as they are; only what is shown swaps the underscores for spaces.
function zoneLabel( zone: string ) {
	return zone.replaceAll( "_", " " );
}

export function WorkspaceSettingsDialog( {
	opener,
	views,
	activeViewId,
	name,
	ready,
	dirty,
	isSavedView,
	canDiscard,
	canDeleteView,
	automatic,
	autosaveOn,
	onAutosave,
	saveProblem,
	saveNotice,
	saveBlocked,
	saveError,
	savedOnServer,
	readOnlyReason,
	onSelectView,
	onNameChange,
	onNewView,
	onDuplicateView,
	onSaveView,
	onDiscardChanges,
	onDeleteView,
	connections,
	savedRecordHours,
	onSavedRecordHours,
	onClose,
}: {
	opener: HTMLElement;
	views: readonly ViewPickerItem[];
	activeViewId: string;
	name: string;
	ready: boolean;
	dirty: boolean;
	isSavedView: boolean;
	canDiscard: boolean;
	canDeleteView: boolean;
	// Autosave is on for someone who may save, so there is no Save view button.
	automatic: boolean;
	autosaveOn: boolean;
	onAutosave: ( on: boolean ) => void;
	// Why the view is not getting saved; empty while all is well.
	saveProblem: string;
	saveNotice: string;
	// Another device changed the view, so it is not sent until the user chooses what to keep.
	saveBlocked: boolean;
	saveError: string;
	savedOnServer: boolean;
	// Why views can be opened and arranged here but not saved. Empty when they can be saved.
	readOnlyReason: string;
	onSelectView: ( id: string ) => void;
	onNameChange: ( name: string ) => void;
	onNewView: () => void;
	onDuplicateView: () => void;
	onSaveView: () => void;
	onDiscardChanges: () => void;
	onDeleteView: () => Promise<boolean>;
	connections: SourceConnections;
	savedRecordHours?: number;
	onSavedRecordHours?: ( hours: number ) => void;
	onClose: () => void;
} ) {
	const preference                        = useZone();
	const t                                 = useTranslations( "dashboard.workspace" );
	const updateT                           = useTranslations( "dashboard.update" );
	const pickerT                           = useTranslations( "common.viewPicker" );
	const selectedPickerView                = views.find( ( view ) => view.id === activeViewId );
	const selectedCounts                    = countViewItems( selectedPickerView ?? [] );
	const selectedSummaryParts: string[]    = [];
	if ( selectedCounts.tableCount > 0 ) {
		selectedSummaryParts.push( pickerT( "tables", { count: selectedCounts.tableCount } ) );
	}
	if ( selectedCounts.chartCount > 0 ) {
		selectedSummaryParts.push( pickerT( "charts", { count: selectedCounts.chartCount } ) );
	}
	if ( selectedCounts.cardCount > 0 ) {
		selectedSummaryParts.push( pickerT( "cards", { count: selectedCounts.cardCount } ) );
	}
	const formId                            = useId();
	const readOnlyId                        = useId();
	const readOnly                          = !!readOnlyReason;
	const autosaveHintId                    = useId();
	const errorId                           = useId();
	const statusId                          = useId();
	const savedRecordsHintId                = useId();
	const nameRef                           = useRef<HTMLInputElement>( null );
	const [ confirmation, setConfirmation ] = useState<"discard" | "delete" | null>( null );
	const confirmingDelete                  = confirmation === "delete";
	const confirmButtonRef                  = useRef<HTMLButtonElement>( null );
	const discardButtonRef                  = useRef<HTMLButtonElement>( null );
	const deleteButtonRef                   = useRef<HTMLButtonElement>( null );
	const viewName                          = name.trim() || t( "untitledView" );
	const nameMissing                       = !name.trim() && ( automatic || !!saveError );
	const nameHelpId                        = automatic ? statusId : errorId;

	// With autosave on, what was changed is saved already: discarding saves the opening version over it.
	const discardQuestion = automatic ? "confirmRevertView" : "confirmDiscardView";

	function createDraft( action: () => void ) {
		action();
		nameRef.current?.focus();
		window.requestAnimationFrame( () => nameRef.current?.select() );
	}

	function viewStateKey() {
		if ( !isSavedView ) {
			return "viewDraft";
		}
		return dirty && !automatic ? "unsavedView" : "viewUpToDate";
	}

	async function confirmChange() {
		if ( confirmingDelete && !( await onDeleteView() ) ) {
			return;
		}
		if ( !confirmingDelete ) {
			onDiscardChanges();
		}
		setConfirmation( null );
		window.requestAnimationFrame( () => nameRef.current?.focus() );
	}

	function cancelConfirmation() {
		const trigger = confirmingDelete ? deleteButtonRef : discardButtonRef;
		setConfirmation( null );
		window.requestAnimationFrame( () => trigger.current?.focus() );
	}

	function requestConfirmation( action: "discard" | "delete" ) {
		setConfirmation( action );
		window.requestAnimationFrame( () => confirmButtonRef.current?.focus() );
	}

	function cancelOnEscape( event: KeyboardEvent<HTMLFormElement> ) {
		if ( !confirmation || event.key !== "Escape" ) {
			return;
		}
		event.preventDefault();
		cancelConfirmation();
	}

	function submitView( event: FormEvent<HTMLFormElement> ) {
		event.preventDefault();
		if ( confirmation || readOnly || saveBlocked ) {
			return;
		}
		if ( !automatic ) {
			onSaveView();
		}
		if ( !name.trim() ) {
			nameRef.current?.focus();
		}
	}

	return (
		<Modal
			title    ={ t( "settings" ) }
			opener   ={ opener }
			onClose  ={ confirmation ? cancelConfirmation : onClose }
			className={ styles.workspaceSettings }
			footer   ={
				<>
					<div className={ styles.workspaceVersion }>
						<span>
							{ APP_VERSION ? t( "version", { version: APP_VERSION } ) : t( "versionUnavailable" ) }
						</span>
						<a href={ `${ ROWBOARD_UPSTREAM_URL }/releases` }>{ updateT( "notes" ) }</a>
					</div>
					<div className={ styles.workspaceFooterActions }>
						<Button type="button" onClick={ onClose }>
							{ t( "done" ) }
						</Button>
						{ !automatic && (
							<Button
								variant         ="primary"
								type            ="submit"
								form            ={ formId }
								className       ={ styles.blockedSave }
								disabled        ={ !ready || !!confirmation || readOnly }
								aria-disabled   ={ saveBlocked || undefined }
								aria-describedby={ readOnly ? readOnlyId : undefined }
							>
								{ t( "saveView" ) }
							</Button>
						) }
					</div>
				</>
			}
		>
			<div className={ styles.workspaceSections }>
				<form id={ formId } onKeyDown={ cancelOnEscape } onSubmit={ submitView }>
					<SettingsSection
						title      ={ t( "viewSettings" ) }
						description={ t( savedOnServer ? "serverViews" : "localViews" ) }
						status     ={
							<>
								<p
									id       ={ statusId }
									className={ styles.saveState }
									role     ={ automatic ? undefined : "status" }
								>
									{ saveNotice || t( viewStateKey() ) }
								</p>
								{ automatic && (
									<span role="status" className={ styles.visuallyHidden }>
										{ saveProblem }
									</span>
								) }
								{ readOnly && (
									<p id={ readOnlyId } className={ styles.saveState }>
										{ readOnlyReason }
									</p>
								) }
							</>
						}
					>
						<div className={ styles.workspaceViewSelector }>
							<SingleChoiceDropdown
								label   ={ t( "selectedView" ) }
								value   ={ activeViewId }
								options ={ views.map( ( view ) => ( { value: view.id, label: view.name } ) ) }
								onChange={ onSelectView }
								disabled={ !ready || !!confirmation }
							/>
							<Button
								type    ="button"
								disabled={ !ready || !!confirmation }
								onClick ={ () => createDraft( onNewView ) }
							>
								{ t( "newView" ) }
							</Button>
						</div>
						<div className={ styles.workspaceField }>
							<label className={ styles.workspaceLabel }>
								{ t( "viewName" ) }
								<input
									ref             ={ nameRef }
									value           ={ name }
									disabled        ={ !ready || !!confirmation }
									aria-invalid    ={ nameMissing || undefined }
									aria-describedby={ nameMissing ? nameHelpId : undefined }
									onChange        ={ ( event ) => onNameChange( event.target.value ) }
								/>
							</label>
							<p className={ styles.saveState }>{ selectedSummaryParts.join( ", " ) }</p>
						</div>
						<div className={ styles.workspaceGroup }>
							{ confirmation ? (
								<div className={ styles.workspaceConfirmation }>
									<p>
										{ t( confirmingDelete ? "confirmDeleteView" : discardQuestion, {
											name: viewName,
										} ) }
									</p>
									<div className={ styles.workspaceViewActions }>
										<Button
											ref    ={ confirmButtonRef }
											type   ="button"
											onClick={ cancelConfirmation }
										>
											{ t( "cancel" ) }
										</Button>
										<Button
											variant={ confirmingDelete ? "dangerConfirm" : "destructive" }
											type   ="button"
											onClick={ confirmChange }
										>
											{ t( confirmingDelete ? "deleteView" : "discardView" ) }
										</Button>
									</div>
								</div>
							) : (
								<div className={ styles.workspaceViewActions }>
									<Button
										type    ="button"
										disabled={ !ready }
										onClick ={ () => createDraft( onDuplicateView ) }
									>
										{ t( "duplicateView" ) }
									</Button>
									<Button
										variant ="destructive"
										ref     ={ discardButtonRef }
										type    ="button"
										disabled={ !ready || !canDiscard }
										onClick ={ () => requestConfirmation( "discard" ) }
									>
										{ t( "discardView" ) }
									</Button>
									<Button
										variant         ="destructive"
										ref             ={ deleteButtonRef }
										type            ="button"
										disabled        ={ !ready || !canDeleteView || ( readOnly && isSavedView ) }
										aria-describedby={ readOnly && isSavedView ? readOnlyId : undefined }
										onClick         ={ () => requestConfirmation( "delete" ) }
									>
										{ t( "deleteView" ) }
									</Button>
								</div>
							) }
							{ !canDeleteView && <p className={ styles.saveState }>{ t( "keepSavedView" ) }</p> }
							{ saveError && (
								<p id={ errorId } className={ styles.tableError } role="alert">
									{ saveError }
								</p>
							) }
						</div>
					</SettingsSection>
				</form>
				{ !readOnly && (
					<SettingsSection title={ t( "autosaveTitle" ) }>
						<div>
							<label className={ styles.workspaceToggle }>
								<input
									type            ="checkbox"
									checked         ={ autosaveOn }
									disabled        ={ !ready || !!confirmation }
									aria-describedby={ autosaveHintId }
									onChange        ={ ( event ) => onAutosave( event.target.checked ) }
								/>
								{ t( "autosaveSetting" ) }
							</label>
							<p id={ autosaveHintId } className={ styles.workspaceToggleHint }>
								{ t( savedOnServer ? "autosaveHintServer" : "autosaveHintLocal" ) }
							</p>
						</div>
					</SettingsSection>
				) }
				<SettingsSection title={ t( "timeZone" ) } description={ t( "timeZoneHint" ) }>
					<div className={ styles.workspaceField }>
						<SearchableDropdown
							label      ={ t( "timeZone" ) }
							showLabel  ={ false }
							value      ={ preference.invalid ? "" : preference.zone }
							placeholder={ preference.invalid ? zoneLabel( preference.zone ) : undefined }
							options    ={ preference.zones.map( ( zone ) => ( {
								value: zone,
								label: zoneLabel( zone ),
							} ) ) }
							onChange   ={ preference.select }
						/>
						{ preference.invalid && (
							<p className={ styles.saveState } role="status">
								{ t( "invalidZone" ) }
							</p>
						) }
						{ preference.failed && (
							<p className={ styles.saveState } role="status">
								{ t( "zoneFailed" ) }
							</p>
						) }
					</div>
				</SettingsSection>
				<RememberedSources connections={ connections } />
				{ savedRecordHours !== undefined && onSavedRecordHours && (
					<SettingsSection
						title        ={ t( "savedRecords" ) }
						description  ={ t( "savedRecordHint" ) }
						descriptionId={ savedRecordsHintId }
					>
						<label className={ `${ styles.workspaceLabel } ${ styles.workspaceHours }` }>
							{ t( "savedRecordHours" ) }
							<NumberSetting
								min        ={ SAVED_RECORD_HOURS.min }
								max        ={ SAVED_RECORD_HOURS.max }
								value      ={ savedRecordHours }
								describedBy={ savedRecordsHintId }
								onCommit   ={ onSavedRecordHours }
							/>
						</label>
					</SettingsSection>
				) }
			</div>
		</Modal>
	);
}

export function AddTableDialog( {
	opener,
	datasetId,
	options,
	onDatasetChange,
	onAddTable,
	lockDatasetSelection = false,
	lockAddTable = false,
	importContent,
	onClose,
}: {
	opener: HTMLElement;
	datasetId: string;
	options: SingleChoiceOption[];
	onDatasetChange: ( id: string ) => void;
	onAddTable: () => void;
	lockDatasetSelection?: boolean;
	lockAddTable?: boolean;
	importContent?: ReactNode;
	onClose: () => void;
} ) {
	const t = useTranslations( "dashboard.workspace" );
	return (
		<Modal
			title  ={ t( "addTable" ) }
			opener ={ opener }
			onClose={ onClose }
			footer ={
				<>
					<Button type="button" onClick={ onClose }>
						{ t( "cancel" ) }
					</Button>
					<Button variant="primary" type="submit" form="add-table-form" disabled={ lockAddTable }>
						{ t( "addTable" ) }
					</Button>
				</>
			}
		>
			<form
				id       ="add-table-form"
				className={ styles.viewBar }
				onSubmit ={ ( event ) => {
					event.preventDefault();
					onAddTable();
				} }
			>
				<SingleChoiceDropdown
					label   ={ t( "dataset" ) }
					value   ={ datasetId }
					options ={ options }
					onChange={ onDatasetChange }
					disabled={ lockDatasetSelection }
					focusOnDialogOpen
				/>
			</form>
			{ importContent }
		</Modal>
	);
}
