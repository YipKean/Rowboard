import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { MAX_GROUP_NAME, type FormatGroup, type MessageFormat } from "@/lib/messageFormats/document";
import FormatCard, { type CardActions } from "./FormatCard";
import styles from "./messageFormats.module.css";

/** A one-line form for a group's name, new or changed. */
export function GroupNameForm( {
	initial = "",
	submitLabel,
	onSubmit,
	onClose,
}: {
	initial?: string;
	submitLabel: string;
	/** Saves the name and returns what went wrong, in words, or null. */
	onSubmit: ( name: string ) => Promise<string | null>;
	onClose: () => void;
} ) {
	const t                   = useTranslations( "messageFormats.groups" );
	const id                  = useId();
	const [ name, setName ]   = useState( initial );
	const [ error, setError ] = useState( "" );

	async function submit( event: FormEvent ) {
		event.preventDefault();
		const problem = await onSubmit( name );
		if ( problem ) {
			setError( problem );
		} else {
			onClose();
		}
	}

	return (
		<form className={ styles.groupForm } onSubmit={ submit }>
			<label className={ styles.label } htmlFor={ id }>
				{ t( "name" ) }
			</label>
			<div className={ styles.formActions }>
				<input
					autoFocus
					id          ={ id }
					value       ={ name }
					maxLength   ={ MAX_GROUP_NAME }
					autoComplete="off"
					placeholder ={ t( "example" ) }
					onChange    ={ ( event ) => setName( event.target.value ) }
				/>
				<Button variant="primary" type="submit" disabled={ !name.trim() }>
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
	onAdd: ( groupId: string ) => void;
	onRename: ( groupId: string, name: string ) => Promise<string | null>;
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
	const [ renaming, setRenaming ] = useState( false );
	const editsHere                 = group.formats.some( ( format ) => format.id === editingId );
	const nameOf                    = ( { from: { packageName } }: MessageFormat ) =>
		packageName && ( appNames.get( packageName ) ?? packageName );

	return (
		<section className={ styles.group } aria-labelledby={ id }>
			<header className={ styles.groupHeader }>
				<h4 id={ id }>{ group.name }</h4>
				{ canEdit && (
					<div className={ styles.cardActions }>
						<Button
							aria-label={ t( "card.addTo", { group: group.name } ) }
							onClick   ={ () => onAdd( group.id ) }
						>
							<ActionIcon action="add" />
							{ t( "card.add" ) }
						</Button>
						<Button
							iconOnly
							variant   ="quiet"
							aria-label={ t( "groups.rename", { group: group.name } ) }
							onClick   ={ () => setRenaming( true ) }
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
			{ renaming && (
				<GroupNameForm
					initial    ={ group.name }
					submitLabel={ t( "groups.saveName" ) }
					onSubmit   ={ ( name ) => onRename( group.id, name ) }
					onClose    ={ () => setRenaming( false ) }
				/>
			) }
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
				<p className={ styles.empty }>{ t( "groups.emptyGroup" ) }</p>
			) }
		</section>
	);
}
