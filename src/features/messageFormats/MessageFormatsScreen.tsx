"use client";
import FormatComparison from "./FormatComparison";

import { useTranslations } from "next-intl";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { DEMO_MESSAGE_ID } from "@/lib/demo/demoMessage";
import { newId } from "@/lib/newId";
import { activateFormats, readMessage } from "@/lib/messageFormats/apply";
import {
	addGroup,
	removeFormat,
	removeGroup,
	renameGroup,
	saveFormat,
	switchSet,
	type Change,
} from "@/lib/messageFormats/changes";
import {
	MAX_FORMAT_FIELDS,
	MAX_FORMATS,
	MAX_GROUPS,
	type FormatGroup,
	type MessageFormat,
} from "@/lib/messageFormats/document";
import type { FormatDesk, RecentMessage, RecentMessages } from "@/lib/messageFormats/recentMessages";
import { customFieldId, type FieldKind } from "@/lib/messageFormats/wording";
import BuiltInSets from "./BuiltInSets";
import ExportCodeDialog from "./ExportCodeDialog";
import FieldPanel from "./FieldPanel";
import { customFieldsOf, draftFormat, draftOf, newDraft, suggestions, type FormatDraft } from "./formatDraft";
import FormatEditor, { type EditorHandle } from "./FormatEditor";
import FormatGroupSection, { GroupNameForm } from "./FormatGroups";
import type { SaveProblem } from "./formatStorage";
import styles from "./messageFormats.module.css";
import { useFormSave } from "./useFormSave";
import type { MessageFormats } from "./useMessageFormats";

type Removal = { opener: HTMLElement } & (
	{ format: MessageFormat; groupId: string } | { group: FormatGroup }
);

export type MessageFormatsScreenProps = {
	formats: MessageFormats;
	desk: FormatDesk;
	/** False for viewers. */
	mayEdit: boolean;
	/** Types of the columns that earlier custom fields left behind, by field key. */
	knownTypes: Readonly<Record<string, FieldKind>>;
	/** The ids of the fields shown in each live table of the open view. */
	liveTables: readonly ReadonlySet<string>[];
	/** Makes new fields known as columns. */
	onNewFields: ( types: Record<string, FieldKind> ) => void;
	/** Shows fields in the open view's live tables. */
	onShowFields: ( types: Record<string, FieldKind> ) => void;
	onOpenView: () => void;
};

/** Which format reads each recent message, for the counts on the cards and the unread ones. */
function useReading( document: MessageFormats["document"], { messages }: RecentMessages ) {
	return useMemo( () => {
		const active  = activateFormats( document );
		const counts  = new Map<string, number>();
		const tests   = new Map<string, string>();
		const readIds = new Set<string>();
		for ( const message of messages ) {
			const own = readMessage( active, message, message.packageName )?.format.id;
			if ( own ) {
				counts.set( own, ( counts.get( own ) ?? 0 ) + 1 );
				tests.set( own, tests.get( own ) ?? _wholeText( message ) );
			}
			if ( own || ( message.rule && !active.setsOff.has( message.rule.split( "." )[ 0 ] ) ) ) {
				readIds.add( message.id );
			}
		}
		return { counts: messages.length ? counts : null, tests, isRead: ( id: string ) => readIds.has( id ) };
	}, [ document, messages ] );
}

function _wholeText( message: RecentMessage ) {
	return message.bigText || message.text || message.title;
}

function useProblemText() {
	const t = useTranslations( "messageFormats.problems" );
	return ( problem: SaveProblem | null ) => {
		const limits: Partial<Record<SaveProblem, number>> = {
			groupLimit: MAX_GROUPS,
			formatLimit: MAX_FORMATS,
			fieldLimit: MAX_FORMAT_FIELDS,
		};
		return problem && t( problem, { max: limits[ problem ] ?? 0 } );
	};
}

function RemoveDialog( {
	removal,
	onConfirm,
	onClose,
}: {
	removal: Removal;
	onConfirm: () => Promise<string | null>;
	onClose: () => void;
} ) {
	const t                       = useTranslations( "messageFormats" );
	const { saving, error, save } = useFormSave();
	const title                   = t( "format" in removal ? "card.removeTitle" : "groups.removeTitle" );
	return (
		<Modal
			title  ={ title }
			opener ={ removal.opener }
			onClose={ onClose }
			footer ={
				<>
					<Button data-modal-focus onClick={ onClose }>
						{ t( "groups.cancel" ) }
					</Button>
					<Button
						variant  ="dangerConfirm"
						aria-busy={ saving }
						onClick  ={ () => void save( onConfirm, onClose ) }
					>
						{ title }
					</Button>
				</>
			}
		>
			<p className={ styles.removeMessage }>
				{ "format" in removal
					? t( "card.removeMessage", { wording: removal.format.wording } )
					: t( "groups.removeMessage", {
							group: removal.group.name,
							count: removal.group.formats.length,
						} ) }
			</p>
			{ error && (
				<p className={ styles.error } role="alert">
					{ error }
				</p>
			) }
		</Modal>
	);
}

export default function MessageFormatsScreen( {
	formats,
	desk,
	mayEdit,
	knownTypes,
	liveTables,
	onNewFields,
	onShowFields,
	onOpenView,
}: MessageFormatsScreenProps ) {
	const t                               = useTranslations( "messageFormats" );
	const problemText                     = useProblemText();
	const recent                          = useSyncExternalStore( desk.subscribe, desk.recent, desk.recent );
	const { document, change, readOnly }  = formats;
	const reading                         = useReading( document, recent );
	const editorRef                       = useRef<EditorHandle>( null );
	const draftOpener                     = useRef<HTMLElement | null>( null );
	const draftRevision                   = useRef( 0 );
	const screenRef                       = useRef<HTMLElement>( null );
	const headingRef                      = useRef<HTMLHeadingElement>( null );
	const [ draft, setDraft ]             = useState<FormatDraft | null>( null );
	// The draft as it was opened. This screen can be hidden meanwhile, and the draft stays.
	const [ openedDraft, setOpenedDraft ] = useState<FormatDraft | null>( null );
	useUnsavedEditor( !!draft && JSON.stringify( draft ) !== JSON.stringify( openedDraft ) );
	const [ addingGroup, setAddingGroup ] = useState( false );
	const [ removal, setRemoval ]         = useState<Removal | null>( null );
	const [ exporting, setExporting ]     = useState<{ format: MessageFormat; opener: HTMLElement } | null>( null );
	const [ notice, setNotice ]           = useState<"saved" | "savedColumn" | null>( null );
	const [ switchError, setSwitchError ] = useState( "" );
	const canEdit                         = mayEdit && readOnly === null;
	const readOnlyReason                  = mayEdit ? readOnly : "viewer";
	const appNames                        = useMemo(
		() => new Map( recent.apps.map( ( app ) => [ app.packageName, app.appName || app.packageName ] ) ),
		[ recent.apps ]
	);
	const lastGroup                       = document.groups.at( -1 );
	// How many of the live tables could still show a field.
	const without                         = ( key: string ) => liveTables.filter( ( shown ) => !shown.has( customFieldId( key ) ) ).length;

	async function save( make: Change ) {
		return problemText( await change( make ) );
	}

	function open( next: FormatDraft, opener?: HTMLElement ) {
		if ( draft ) {
			editorRef.current?.focus();
			return;
		}
		draftRevision.current++;
		draftOpener.current =
			opener ??
			( window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null );
		setNotice( null );
		setDraft( next );
		setOpenedDraft( next );
	}

	function startFormat( groupId = lastGroup?.id ?? newId( "group" ), wording = "", opener?: HTMLElement ) {
		open( newDraft( newId( "format" ), groupId, { wording } ), opener );
	}

	function edit( format: MessageFormat, opener: HTMLElement ) {
		const group = document.groups.find( ( item ) => item.formats.some( ( entry ) => entry.id === format.id ) );
		open( draftOf( format, group?.id ?? "", reading.tests.get( format.id ) ?? "" ), opener );
	}

	async function saveDraft(
		current: FormatDraft,
		types: Record<string, FieldKind>,
		submittedRevision: number
	) {
		const selectedTypes = Object.fromEntries(
			customFieldsOf( current.wording ).map( ( key ) => [
				key,
				Object.hasOwn( current.types, key )
					? current.types[ key ]
					: Object.hasOwn( types, key )
						? types[ key ]
						: document.fields[ key ].type,
			] )
		);
		const problem       = await save(
			saveFormat( {
				format: draftFormat( current ),
				group: {
					id: current.groupId,
					// Also for a group that another device deleted meanwhile.
					name:
						document.groups.find( ( group ) => group.id === current.groupId )?.name ??
						t( "groups.defaultName" ),
				},
				types: selectedTypes,
				isNew: current.isNew,
				original: current.original,
			} )
		);
		if ( problem ) {
			return problem;
		}
		const shown         = customFieldsOf( current.wording )
			.filter( ( key ) => without( key ) > 0 && !current.hidden.includes( key ) )
			.map( ( key ) => [ key, selectedTypes[ key ] ] as const );
		onNewFields( types );
		if ( shown.length ) {
			onShowFields( Object.fromEntries( shown ) );
		}
		if ( draftRevision.current === submittedRevision ) {
			draftRevision.current++;
			setDraft( null );
			setNotice( shown.length ? "savedColumn" : "saved" );
			headingRef.current?.focus();
		}
		return null;
	}

	const editor      = draft && (
		<FormatEditor
			key        ={ draft.id }
			ref        ={ editorRef }
			draft      ={ draft }
			document   ={ document }
			apps       ={ recent.apps }
			knownTypes ={ knownTypes }
			without    ={ without }
			suggestions={ suggestions( recent.messages, ( message ) => reading.isRead( message.id ) ) }
			onChange   ={ ( changes ) => {
				draftRevision.current++;
				setDraft( ( current ) => current && { ...current, ...changes } );
			} }
			onSave     ={ ( types ) => saveDraft( draft, types, draftRevision.current ) }
			onCancel   ={ () => {
				const revision = ++draftRevision.current;
				const opener   = draftOpener.current;
				const id       = opener?.dataset.formatOpener;
				setDraft( null );
				requestAnimationFrame( () => {
					if ( draftRevision.current !== revision ) {
						return;
					}
					const restored = id
						? Array.from(
								screenRef.current?.querySelectorAll<HTMLElement>(
									"button[data-format-opener]"
								) ?? []
							).find( ( item ) => item.dataset.formatOpener === id )
						: null;
					( opener?.isConnected ? opener : ( restored ?? headingRef.current ) )?.focus();
				} );
			} }
		/>
	);
	const editingId   = draft && !draft.isNew ? draft.id : null;
	// A format stays where it is while it is edited, also after another group is chosen for it.
	const editorGroup = document.groups.find( ( group ) =>
		editingId ? group.formats.some( ( format ) => format.id === editingId ) : group.id === draft?.groupId
	)?.id;

	return (
		<section
			ref            ={ screenRef }
			className      ={ styles.screen }
			aria-labelledby="message-formats-title"
			data-tour-read ={ reading.isRead( DEMO_MESSAGE_ID ) || undefined }
		>
			<header className={ styles.intro }>
				<h2 id="message-formats-title">{ t( "title" ) }</h2>
				<p>{ t( "intro" ) }</p>
			</header>
			{ !formats.ready && <p role="status">{ t( "loading" ) }</p> }
			{ formats.ready && readOnlyReason && (
				<p className={ styles.notice } role="status">
					{ t( `readOnly.${ readOnlyReason }` ) }
				</p>
			) }
			<div className={ styles.columns }>
				<div className={ styles.main }>
					<BuiltInSets
						sets    ={ formats.sets }
						setsOff ={ document.builtInOff }
						canEdit ={ canEdit }
						onSwitch={ async ( id, on ) => setSwitchError( ( await save( switchSet( id, on ) ) ) ?? "" ) }
					/>
					{ switchError && (
						<p className={ styles.error } role="alert">
							{ switchError }
						</p>
					) }
					<section aria-labelledby="own-formats">
						<header className={ styles.sectionHeader }>
							<div>
								<h3 id="own-formats" ref={ headingRef } tabIndex={ -1 }>
									{ t( "groups.title" ) }
								</h3>
								<p>{ t( `groups.${ formats.place }` ) }</p>
							</div>
							{ canEdit && !addingGroup && (
								<Button onClick={ () => setAddingGroup( true ) }>
									<ActionIcon action="add" />
									{ t( "groups.add" ) }
								</Button>
							) }
						</header>
						<div role="status">
							{ notice && (
								<p className={ styles.notice }>
									{ t( `editor.${ notice }` ) }
									<Button variant="quiet" data-tour="open-view" onClick={ onOpenView }>
										{ t( "editor.openView" ) }
									</Button>
								</p>
							) }
						</div>
						{ addingGroup && (
							<GroupNameForm
								submitLabel={ t( "groups.create" ) }
								onSubmit   ={ ( name ) => save( addGroup( newId( "group" ), name ) ) }
								onClose    ={ () => setAddingGroup( false ) }
							/>
						) }
						{ draft && !editorGroup && editor }
						{ document.groups.map( ( group ) => (
							<FormatGroupSection
								key          ={ group.id }
								group        ={ group }
								canEdit      ={ canEdit }
								reads        ={ reading.counts }
								appNames     ={ appNames }
								editor       ={ group.id === editorGroup ? editor : null }
								editingId    ={ editingId }
								onAdd        ={ ( id, opener ) => startFormat( id, "", opener ) }
								onRename     ={ ( id, expectedName, name ) =>
									save( renameGroup( id, expectedName, name ) )
								}
								onRemoveGroup={ ( item, opener ) => setRemoval( { group: item, opener } ) }
								onEdit       ={ edit }
								onRemove     ={ ( format, opener ) =>
									setRemoval( { format, groupId: group.id, opener } )
								}
								onExport     ={ ( format, opener ) => setExporting( { format, opener } ) }
							/>
						) ) }
						{ formats.ready && document.groups.length === 0 && !draft && (
							<div className={ styles.empty }>
								<p>{ t( "groups.empty" ) }</p>
								{ canEdit && (
									<Button
										variant           ="primary"
										aria-label        ={ t( "card.add" ) }
										data-format-opener="empty"
										onClick           ={ ( event ) => startFormat( undefined, "", event.currentTarget ) }
									>
										{ t( "card.add" ) }
									</Button>
								) }
							</div>
						) }
						{ canEdit && (
							<FormatComparison
								document={ document }
								messages={ recent.messages }
								sets    ={ formats.sets }
							/>
						) }
					</section>
				</div>
				<FieldPanel
					document   ={ document }
					canEdit    ={ canEdit }
					editing    ={ draft !== null }
					knownTypes ={ knownTypes }
					preparePick={ ( name ) => {
						const revision = draftRevision.current;
						return () => {
							if ( draftRevision.current !== revision ) {
								return;
							}
							if ( draft ) {
								editorRef.current?.insert( name );
							} else {
								startFormat( undefined, `{${ name }}` );
							}
						};
					} }
					onChange   ={ async ( make, added ) => {
						const problem = await save( make );
						if ( !problem && added ) {
							onNewFields( added );
						}
						return problem;
					} }
				/>
			</div>
			<ModalPresence>
				{ removal && (
					<RemoveDialog
						removal  ={ removal }
						onConfirm={ () =>
							save(
								"format" in removal
									? removeFormat( removal.format, removal.groupId )
									: removeGroup( removal.group )
							)
						}
						onClose  ={ () => setRemoval( null ) }
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ exporting && (
					<ExportCodeDialog
						format ={ exporting.format }
						fields ={ document.fields }
						opener ={ exporting.opener }
						onClose={ () => setExporting( null ) }
					/>
				) }
			</ModalPresence>
		</section>
	);
}
