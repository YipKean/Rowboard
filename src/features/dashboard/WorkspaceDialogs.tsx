"use client";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { Button } from "@/components/ui/button/Button";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import SingleChoiceDropdown, { type SingleChoiceOption } from "@/components/dropdown/SingleChoiceDropdown";
import { Modal } from "@/components/ui/dialog/Modal";
import { SAVED_RECORD_HOURS, type SourceConnections } from "@/lib/datasets/contracts";
import type { ViewPickerItem } from "@/components/view-picker/viewSelection";
import { APP_VERSION, ROWBOARD_UPSTREAM_URL } from "@/lib/version/version";
import NumberSetting from "./NumberSetting";
import RememberedSources from "./RememberedSources";
import styles from "./dashboard.module.css";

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
	const formId                            = useId();
	const readOnlyId                        = useId();
	const readOnly                          = !!readOnlyReason;
	const headingId                         = useId();
	const errorId                           = useId();
	const statusId                          = useId();
	const savedRecordsId                    = useId();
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
			<label>
				{ t( "timeZone" ) }{ " " }
				<select
					style   ={ { maxWidth: "100%" } }
					value   ={ preference.invalid ? "" : preference.zone }
					onChange={ ( event ) => preference.select( event.target.value ) }
				>
					{ preference.invalid && (
						<option disabled value="">
							{ preference.zone }
						</option>
					) }
					{ preference.zones.map( ( zone ) => (
						<option key={ zone } value={ zone }>
							{ zone }
						</option>
					) ) }
				</select>
			</label>
			{ preference.invalid && <p role="status">{ t( "invalidZone" ) }</p> }
			{ preference.failed && <p role="status">{ t( "zoneFailed" ) }</p> }
			<p className={ styles.saveState }>{ t( savedOnServer ? "serverViews" : "localViews" ) }</p>
			{ readOnly && (
				<p id={ readOnlyId } className={ styles.saveState }>
					{ readOnlyReason }
				</p>
			) }
			{ !readOnly && (
				<>
					<label className={ styles.workspaceToggle }>
						<input
							type    ="checkbox"
							checked ={ autosaveOn }
							disabled={ !ready || !!confirmation }
							onChange={ ( event ) => onAutosave( event.target.checked ) }
						/>
						{ t( "autosaveSetting" ) }
					</label>
					<p className={ styles.saveState }>
						{ t( savedOnServer ? "autosaveHintServer" : "autosaveHintLocal" ) }
					</p>
				</>
			) }
			<form
				id       ={ formId }
				className={ styles.workspaceForm }
				onKeyDown={ cancelOnEscape }
				onSubmit ={ submitView }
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
				<section className={ styles.workspaceViewEditor } aria-labelledby={ headingId }>
					<div className={ styles.workspaceViewHeader }>
						<h3 id={ headingId }>{ t( "viewSettings" ) }</h3>
						<p id={ statusId } className={ styles.saveState } role={ automatic ? undefined : "status" }>
							{ saveNotice || t( viewStateKey() ) }
						</p>
						{ automatic && (
							<span role="status" className={ styles.visuallyHidden }>
								{ saveProblem }
							</span>
						) }
					</div>
					<label>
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
					<p className={ styles.saveState }>
						{ pickerT( "tables", {
							count: views.find( ( view ) => view.id === activeViewId )?.tableCount ?? 0,
						} ) }
					</p>
					{ confirmation ? (
						<div className={ styles.workspaceConfirmation }>
							<p>
								{ t( confirmingDelete ? "confirmDeleteView" : discardQuestion, {
									name: viewName,
								} ) }
							</p>
							<div className={ styles.workspaceViewActions }>
								<Button ref={ confirmButtonRef } type="button" onClick={ cancelConfirmation }>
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
				</section>
			</form>
			<RememberedSources connections={ connections } />
			{ savedRecordHours !== undefined && onSavedRecordHours && (
				<section className={ styles.workspaceViewEditor } aria-labelledby={ savedRecordsId }>
					<div className={ styles.workspaceViewHeader }>
						<h3 id={ savedRecordsId }>{ t( "savedRecords" ) }</h3>
					</div>
					<label>
						{ t( "savedRecordHours" ) }
						<NumberSetting
							min        ={ SAVED_RECORD_HOURS.min }
							max        ={ SAVED_RECORD_HOURS.max }
							value      ={ savedRecordHours }
							describedBy={ `${ savedRecordsId }-hint` }
							onCommit   ={ onSavedRecordHours }
						/>
					</label>
					<p id={ `${ savedRecordsId }-hint` } className={ styles.saveState }>
						{ t( "savedRecordHint" ) }
					</p>
				</section>
			) }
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
