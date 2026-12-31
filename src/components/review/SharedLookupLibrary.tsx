"use client";

import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import type { LookupDefinition, LookupEdit } from "@/lib/review/types";
import { CreateLookupFromJson } from "./CreateLookupFromJson";
import { EditLookupDialog } from "./EditLookupDialog";
import styles from "./sharedLookupLibrary.module.css";

export type SharedLookupField = { label: string; lookupId?: string };

export type SharedLookupLibraryProps = {
	lookups: LookupDefinition[];
	fields: SharedLookupField[];
	onCreateLookup: ( name: string ) => string | null;
	// Without the editor below, each card renames and adds values inline with these.
	onRenameLookup?: ( id: string, name: string ) => string | null;
	onAddValues?: ( id: string, text: string ) => string | null;
	// With this, each user list gets a delete button.
	onDeleteLookup?: ( id: string ) => string | null;
	// With these, a pen opens one editor for the name, values and Smart Lookup rules.
	onEditLookup?: ( opened: LookupDefinition, edit: LookupEdit ) => string | null;
	countValueUse?: ( id: string, labels: string[] ) => number;
	limits?: { userLookupCount: number; maxUserLookups: number; maxLookupValues: number };
	meta?: { categoryLookupId?: string; demoLookupIds?: string[] };
	// With this, lists can be created from JSON with their Smart Lookup rules.
	onCreateFromJson?: ( name: string, json: string ) => string | null;
};

export function SharedLookupLibrary( {
	lookups,
	fields,
	onCreateLookup,
	onRenameLookup,
	onAddValues,
	onDeleteLookup,
	onEditLookup,
	countValueUse,
	limits,
	meta,
	onCreateFromJson,
}: SharedLookupLibraryProps ) {
	const t                                   = useTranslations( "review.lookupLibrary" );
	const format                              = useFormatter();
	const [ newName, setNewName ]             = useState( "" );
	const [ createError, setCreateError ]     = useState( "" );
	const [ valueDrafts, setValueDrafts ]     = useState<Record<string, string>>( {} );
	const [ valueErrors, setValueErrors ]     = useState<Record<string, string>>( {} );
	const [ renamingId, setRenamingId ]       = useState<string | null>( null );
	const [ renameDraft, setRenameDraft ]     = useState( "" );
	const [ renameError, setRenameError ]     = useState( "" );
	const [ pendingDelete, setPendingDelete ] = useState<{
		lookup: LookupDefinition;
		opener: HTMLElement;
	} | null>( null );
	const [ deleteError, setDeleteError ]     = useState( "" );
	const [ editing, setEditing ]             = useState<{ lookup: LookupDefinition; opener: HTMLElement } | null>( null );
	const titleRef                            = useRef<HTMLHeadingElement>( null );
	const idPrefix                            = useId();
	const atListLimit                         = limits !== undefined && limits.userLookupCount >= limits.maxUserLookups;
	useUnsavedEditor( !!newName.trim() );

	function keywordCount( lookup: LookupDefinition ) {
		return ( lookup.rules ?? [] ).reduce( ( count, rule ) => count + rule.keywords.length, 0 );
	}

	function fieldsUsing( lookupId: string ) {
		return fields.filter( ( field ) => field.lookupId === lookupId );
	}

	function startRename( lookup: LookupDefinition ) {
		setRenamingId( lookup.id );
		setRenameDraft( lookup.name );
		setRenameError( "" );
	}

	function requestDelete( lookup: LookupDefinition, opener: HTMLElement ) {
		setDeleteError( "" );
		setPendingDelete( { lookup, opener } );
	}

	function closeDelete() {
		setPendingDelete( null );
		setDeleteError( "" );
	}

	// The list's own delete button is gone afterwards, so focus returns to the library heading.
	function confirmDelete() {
		if ( !pendingDelete || !onDeleteLookup ) {
			return;
		}
		const error = onDeleteLookup( pendingDelete.lookup.id );
		if ( error ) {
			setDeleteError( error );
			return;
		}
		closeDelete();
		window.requestAnimationFrame( () => titleRef.current?.focus( { preventScroll: true } ) );
	}

	function deleteMessage( lookup: LookupDefinition ) {
		const usage = fieldsUsing( lookup.id );
		if ( usage.length ) {
			return t( "deleteInUse", {
				lookup: lookup.name,
				fields: format.list(
					usage.map( ( field ) => field.label ),
					{ type: "conjunction" }
				),
			} );
		}
		return t( "deleteConfirmation", { lookup: lookup.name } );
	}

	function deleteFooter( lookup: LookupDefinition ) {
		if ( fieldsUsing( lookup.id ).length ) {
			return (
				<Button type="button" data-modal-focus onClick={ closeDelete }>
					{ t( "close" ) }
				</Button>
			);
		}
		return (
			<>
				<Button type="button" data-modal-focus onClick={ closeDelete }>
					{ t( "cancel" ) }
				</Button>
				<Button variant="dangerConfirm" type="button" onClick={ confirmDelete }>
					{ t( "deleteList" ) }
				</Button>
			</>
		);
	}

	return (
		<section className={ styles.library } aria-labelledby={ `${ idPrefix }-title` }>
			<header className={ styles.intro }>
				<p className={ styles.eyebrow }>{ t( "eyebrow" ) }</p>
				<h2 id={ `${ idPrefix }-title` } ref={ titleRef } tabIndex={ -1 }>
					{ t( "title" ) }
				</h2>
				<p>{ t( "intro" ) }</p>
			</header>

			<section className={ styles.create } aria-labelledby={ `${ idPrefix }-create` }>
				<div>
					<h3 id={ `${ idPrefix }-create` }>{ t( "createTitle" ) }</h3>
					<p>
						{ limits
							? t( "limits", {
									used: limits.userLookupCount,
									max: limits.maxUserLookups,
									values: limits.maxLookupValues,
								} )
							: t( "createHint" ) }
					</p>
				</div>
				<form
					onSubmit={ ( event ) => {
						event.preventDefault();
						const error = onCreateLookup( newName );
						setCreateError( error ?? "" );
						if ( !error ) {
							setNewName( "" );
						}
					} }
				>
					<label htmlFor={ `${ idPrefix }-name` }>{ t( "name" ) }</label>
					<div className={ styles.createControl }>
						<input
							id         ={ `${ idPrefix }-name` }
							value      ={ newName }
							onChange   ={ ( event ) => {
								setNewName( event.target.value );
								setCreateError( "" );
							} }
							maxLength  ={ 40 }
							placeholder={ t( "example" ) }
						/>
						<Button variant="primary" type="submit" disabled={ atListLimit }>
							{ t( "create" ) }
						</Button>
					</div>
					{ createError && (
						<p className={ styles.formError } role="alert">
							{ createError }
						</p>
					) }
				</form>
				{ onCreateFromJson && (
					<CreateLookupFromJson disabled={ atListLimit } onCreate={ onCreateFromJson } />
				) }
			</section>

			<div className={ styles.grid }>
				{ lookups.map( ( lookup ) => {
					const isCategories = lookup.id === meta?.categoryLookupId;
					const listKind     = meta?.demoLookupIds?.includes( lookup.id ) ? "demo" : "user";
					const usage        = fieldsUsing( lookup.id );
					const isRenaming   = renamingId === lookup.id;
					const renameId     = `${ idPrefix }-rename-${ lookup.id }`;
					const valuesId     = `${ idPrefix }-values-${ lookup.id }`;
					const atValueLimit =
						limits !== undefined && lookup.values.length >= limits.maxLookupValues;

					return (
						<article className={ styles.card } key={ lookup.id }>
							<div className={ styles.cardHeader }>
								<div>
									<p className={ styles.lookupKind }>
										{ t( isCategories ? "categories" : listKind ) }
									</p>
									<h3>{ lookup.name }</h3>
								</div>
								{ !isCategories && (
									<div className={ styles.cardActions }>
										{ onEditLookup && (
											<Button
												iconOnly
												type      ="button"
												aria-label={ t( "editListNamed", { lookup: lookup.name } ) }
												title     ={ t( "editList" ) }
												onClick   ={ ( event ) =>
													setEditing( { lookup, opener: event.currentTarget } )
												}
											>
												<ActionIcon action="edit" />
											</Button>
										) }
										{ !onEditLookup && !isRenaming && (
											<Button type="button" onClick={ () => startRename( lookup ) }>
												{ t( "rename" ) }
											</Button>
										) }
										{ onDeleteLookup && (
											<Button
												iconOnly
												variant   ="destructive"
												type      ="button"
												aria-label={ t( "deleteListNamed", { lookup: lookup.name } ) }
												title     ={ t( "deleteList" ) }
												onClick   ={ ( event ) =>
													requestDelete( lookup, event.currentTarget )
												}
											>
												<ActionIcon action="delete" />
											</Button>
										) }
									</div>
								) }
							</div>
							{ isRenaming && (
								<form
									className={ styles.renameForm }
									onSubmit ={ ( event ) => {
										event.preventDefault();
										const error = onRenameLookup?.( lookup.id, renameDraft );
										setRenameError( error ?? "" );
										if ( !error ) {
											setRenamingId( null );
										}
									} }
								>
									<label htmlFor={ renameId }>{ t( "newName" ) }</label>
									<input
										id       ={ renameId }
										value    ={ renameDraft }
										onChange ={ ( event ) => {
											setRenameDraft( event.target.value );
											setRenameError( "" );
										} }
										maxLength={ 40 }
									/>
									<div className={ styles.formActions }>
										<Button variant="primary" type="submit">
											{ t( "saveName" ) }
										</Button>
										<Button type="button" onClick={ () => setRenamingId( null ) }>
											{ t( "cancel" ) }
										</Button>
									</div>
									{ renameError && (
										<p className={ styles.formError } role="alert">
											{ renameError }
										</p>
									) }
								</form>
							) }
							<div className={ styles.values } aria-label={ t( "values", { lookup: lookup.name } ) }>
								{ lookup.values.length ? (
									lookup.values.map( ( value ) => <span key={ value }>{ value }</span> )
								) : (
									<p>{ t( "empty" ) }</p>
								) }
							</div>
							<p className={ styles.usage }>
								{ usage.length
									? t( "usedBy", {
											fields: format.list(
												usage.map( ( field ) => field.label ),
												{ type: "unit" }
											),
										} )
									: t( isCategories ? "noCustomFields" : "noFields" ) }
								{ isCategories && <> { t( "categoryUsage" ) }</> }
							</p>
							{ onEditLookup && (
								<p className={ styles.usage }>
									{ t( "keywordCount", { count: keywordCount( lookup ) } ) }
								</p>
							) }
							{ !onEditLookup && (
								<form
									className={ styles.valuesForm }
									onSubmit ={ ( event ) => {
										event.preventDefault();
										const error = onAddValues?.( lookup.id, valueDrafts[ lookup.id ] ?? "" );
										setValueErrors( ( current ) => ( {
											...current,
											[ lookup.id ]: error ?? "",
										} ) );
										if ( !error ) {
											setValueDrafts( ( current ) => ( { ...current, [ lookup.id ]: "" } ) );
										}
									} }
								>
									<label htmlFor={ valuesId }>
										{ limits
											? t( "addWithCount", {
													used: lookup.values.length,
													max: limits.maxLookupValues,
												} )
											: t( "add" ) }
									</label>
									<textarea
										id         ={ valuesId }
										value      ={ valueDrafts[ lookup.id ] ?? "" }
										onChange   ={ ( event ) => {
											setValueDrafts( ( current ) => ( {
												...current,
												[ lookup.id ]: event.target.value,
											} ) );
											setValueErrors( ( current ) => ( { ...current, [ lookup.id ]: "" } ) );
										} }
										rows       ={ 3 }
										maxLength  ={ limits ? 1500 : undefined }
										placeholder={ t( "onePerLine" ) }
									/>
									<p>{ t( "appendHint" ) }</p>
									<Button variant="primary" type="submit" disabled={ atValueLimit }>
										{ t( "add" ) }
									</Button>
									{ valueErrors[ lookup.id ] && (
										<p className={ styles.formError } role="alert">
											{ valueErrors[ lookup.id ] }
										</p>
									) }
								</form>
							) }
						</article>
					);
				} ) }
			</div>
			<ModalPresence>
				{ pendingDelete && (
					<Modal
						title  ={ t( "deleteList" ) }
						opener ={ pendingDelete.opener }
						onClose={ closeDelete }
						footer ={ deleteFooter( pendingDelete.lookup ) }
					>
						<p className={ styles.deleteMessage }>{ deleteMessage( pendingDelete.lookup ) }</p>
						{ deleteError && (
							<p className={ styles.formError } role="alert">
								{ deleteError }
							</p>
						) }
					</Modal>
				) }
			</ModalPresence>
			<ModalPresence>
				{ editing && onEditLookup && countValueUse && (
					<EditLookupDialog
						lookup       ={ editing.lookup }
						opener       ={ editing.opener }
						maxValues    ={ limits?.maxLookupValues }
						countValueUse={ countValueUse }
						onSave       ={ onEditLookup }
						onClose      ={ () => setEditing( null ) }
					/>
				) }
			</ModalPresence>
		</section>
	);
}
