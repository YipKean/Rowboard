import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { Button } from "@/components/ui/button/Button";
import DisclosurePanel from "@/components/ui/disclosure/DisclosurePanel";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { MAX_GROUP_NAME, type FormatGroup, type MessageFormat } from "@/lib/messageFormats/document";
import FormatCard, { type CardActions } from "./FormatCard";
import styles from "./messageFormats.module.css";
import { useFormSave } from "./useFormSave";

/** A one-line form for a group's name, new or changed. */
export function GroupNameForm( {
	initial = "",
	submitLabel,
	inputRef,
	onSubmit,
	onClose,
}: {
	initial?: string;
	submitLabel: string;
	inputRef?: Ref<HTMLInputElement>;
	/** Saves the name and returns what went wrong, in words, or null. */
	onSubmit: ( name: string ) => Promise<string | null>;
	onClose: () => void;
} ) {
	const t                       = useTranslations( "messageFormats.groups" );
	const id                      = useId();
	const [ name, setName ]       = useState( initial );
	const { saving, error, save } = useFormSave();
	useUnsavedEditor( name.trim() !== initial.trim() );

	function submit( event: FormEvent ) {
		event.preventDefault();
		void save( () => onSubmit( name ), onClose );
	}

	return (
		<form className={ styles.groupForm } onSubmit={ submit }>
			<label className={ styles.label } htmlFor={ id }>
				{ t( "name" ) }
			</label>
			<div className={ styles.formActions }>
				<input
					autoFocus
					ref         ={ inputRef }
					id          ={ id }
					value       ={ name }
					readOnly    ={ saving }
					maxLength   ={ MAX_GROUP_NAME }
					autoComplete="off"
					placeholder ={ t( "example" ) }
					onChange    ={ ( event ) => setName( event.target.value ) }
				/>
				<Button variant="primary" type="submit" disabled={ !name.trim() } aria-busy={ saving }>
					{ submitLabel }
				</Button>
				<Button onClick={ onClose }>{ t( "cancel" ) }</Button>
			</div>
			{ error && (
				<p className={ styles.error } role="alert">
					{ error }
				</p>
			) }
		</form>
	);
}

export type GroupActions = {
	onAdd: ( groupId: string, opener: HTMLElement ) => void;
	onRename: ( groupId: string, expectedName: string, name: string ) => Promise<string | null>;
	onRemoveGroup: ( group: FormatGroup, opener: HTMLElement ) => void;
};

export default function FormatGroupSection( {
	group,
	canEdit,
	reads,
	appNames,
	editor,
	editingId,
	onAdd,
	onRename,
	onRemoveGroup,
	...cardActions
}: GroupActions &
	CardActions & {
		group: FormatGroup;
		canEdit: boolean;
		reads: ReadonlyMap<string, number> | null;
		appNames: ReadonlyMap<string, string>;
		/** The open editor, when it belongs in this group. */
		editor: ReactNode;
		editingId: string | null;
	} ) {
	const t                         = useTranslations( "messageFormats" );
	const id                        = useId();
	const nameRef                   = useRef<HTMLInputElement>( null );
	// The name the rename started from, so saving it can tell when someone else renamed the group since.
	const [ renaming, setRenaming ] = useState<string | null>( null );
	const [ folded, setFolded ]     = useState( false );
	// A group never hides its own editor: one that receives it opens.
	if ( editor && folded ) {
		setFolded( false );
	}
	const editsHere                 = group.formats.some( ( format ) => format.id === editingId );
	const nameOf                    = ( { from: { packageName } }: MessageFormat ) =>
		packageName && ( appNames.get( packageName ) ?? packageName );

	function rename() {
		if ( renaming === null ) {
			setRenaming( group.name );
		} else {
			nameRef.current?.focus();
		}
	}

	return (
		<section className={ styles.group } aria-labelledby={ id }>
			<header className={ styles.groupHeader }>
				<div className={ styles.groupTitle }>
					<h4>
						<button
							type         ="button"
							className    ={ styles.groupToggle }
							aria-expanded={ !folded }
							aria-controls={ `${ id }-formats` }
							disabled     ={ Boolean( editor ) }
							onClick      ={ () => setFolded( !folded ) }
						>
							<ActionIcon action="disclose" />
							<span id={ id }>{ group.name }</span>
						</button>
					</h4>
					<span>{ t( "groups.count", { count: group.formats.length } ) }</span>
				</div>
				{ canEdit && (
					<div className={ styles.cardActions }>
						<Button
							variant           ="quiet"
							aria-label        ={ t( "card.addTo", { group: group.name } ) }
							data-format-opener={ `group:${ group.id }` }
							onClick           ={ ( event ) => onAdd( group.id, event.currentTarget ) }
						>
							<ActionIcon action="add" />
							{ t( "card.add" ) }
						</Button>
						<Button
							iconOnly
							variant   ="quiet"
							aria-label={ t( "groups.rename", { group: group.name } ) }
							onClick   ={ rename }
						>
							<ActionIcon action="edit" />
						</Button>
						<Button
							iconOnly
							variant   ="destructive"
							aria-label={ t( "groups.remove", { group: group.name } ) }
							onClick   ={ ( event ) => onRemoveGroup( group, event.currentTarget ) }
						>
							<ActionIcon action="delete" />
						</Button>
					</div>
				) }
			</header>
			{ renaming !== null && (
				<GroupNameForm
					inputRef   ={ nameRef }
					initial    ={ renaming }
					submitLabel={ t( "groups.saveName" ) }
					onSubmit   ={ ( name ) => onRename( group.id, renaming, name ) }
					onClose    ={ () => setRenaming( null ) }
				/>
			) }
			<DisclosurePanel id={ `${ id }-formats` } open={ !folded }>
				{ !editsHere && editor }
				{ group.formats.map( ( format ) =>
					format.id === editingId ? (
						<div key={ format.id }>{ editor }</div>
					) : (
						<FormatCard
							key    ={ format.id }
							format ={ format }
							reads  ={ reads && ( reads.get( format.id ) ?? 0 ) }
							appName={ nameOf( format ) }
							canEdit={ canEdit }
							{ ...cardActions }
						/>
					)
				) }
				{ group.formats.length === 0 && !editor && (
					<div className={ styles.emptyGroup }>{ t( "groups.emptyGroup" ) }</div>
				) }
			</DisclosurePanel>
		</section>
	);
}
