"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button/Button";
import type { AccountSummary } from "@/lib/session/accounts";
import styles from "./account.module.css";

export type MemberAction = "reset" | "remove";

type AccountMemberProps = {
	account: AccountSummary;
	isYou: boolean;
	open: MemberAction | null;
	problemId?: string;
	onSwitchRole: () => void;
	onOpen: ( action: MemberAction, opener: HTMLButtonElement ) => void;
	onCancel: () => void;
	onReset: ( password: string ) => void;
	onRemove: () => void;
};

/** One account in the Members list, with its role switch and the reset or remove step when open. */
export default function AccountMember( {
	account,
	isYou,
	open,
	problemId,
	onSwitchRole,
	onOpen,
	onCancel,
	onReset,
	onRemove,
}: AccountMemberProps ) {
	const t        = useTranslations( "account.accounts.members" );
	const roles    = useTranslations( "account.roles" );
	const role     = roles( account.role );
	const isEditor = account.role === "editor";

	if ( isYou || account.role === "owner" ) {
		return (
			<li className={ styles.member }>
				<div className={ styles.memberWho }>
					<span className={ styles.memberName }>{ account.username }</span>
					<span className={ styles.memberRole }>{ isYou ? t( "you", { role } ) : role }</span>
				</div>
			</li>
		);
	}
	return (
		<li className={ styles.member }>
			<div className={ styles.memberWho }>
				<span className={ styles.memberName }>{ account.username }</span>
				<span className={ styles.memberRole }>{ role }</span>
			</div>
			<div className={ styles.memberActions }>
				<Button variant="quiet" type="button" onClick={ onSwitchRole }>
					{ isEditor ? t( "makeViewer" ) : t( "makeEditor" ) }
				</Button>
				<Button
					variant      ="quiet"
					type         ="button"
					aria-expanded={ open === "reset" }
					onClick      ={ ( event ) => onOpen( "reset", event.currentTarget ) }
				>
					{ t( "reset" ) }
				</Button>
				<Button
					variant      ="destructive"
					type         ="button"
					aria-expanded={ open === "remove" }
					onClick      ={ ( event ) => onOpen( "remove", event.currentTarget ) }
				>
					{ t( "remove" ) }
				</Button>
			</div>
			{ open === "reset" && (
				<ResetPanel
					username ={ account.username }
					problemId={ problemId }
					onCancel ={ onCancel }
					onReset  ={ onReset }
				/>
			) }
			{ open === "remove" && (
				<RemovePanel username={ account.username } onCancel={ onCancel } onRemove={ onRemove } />
			) }
		</li>
	);
}

type ResetPanelProps = {
	username: string;
	problemId?: string;
	onCancel: () => void;
	onReset: ( password: string ) => void;
};

function ResetPanel( { username, problemId, onCancel, onReset }: ResetPanelProps ) {
	const t                         = useTranslations( "account.accounts" );
	const inputId                   = useId();
	const hintId                    = useId();
	const [ password, setPassword ] = useState( "" );

	function submit( event: FormEvent<HTMLFormElement> ) {
		event.preventDefault();
		onReset( password );
	}

	function cancelOnEscape( event: KeyboardEvent<HTMLFormElement> ) {
		if ( event.key === "Escape" ) {
			event.preventDefault();
			onCancel();
		}
	}

	return (
		<form className={ styles.memberPanel } method="post" onSubmit={ submit } onKeyDown={ cancelOnEscape }>
			<div className={ styles.field }>
				<label htmlFor={ inputId }>{ t( "members.newPassword", { username } ) }</label>
				<input
					id              ={ inputId }
					type            ="password"
					autoComplete    ="new-password"
					autoFocus
					required
					value           ={ password }
					aria-describedby={ problemId ? `${ hintId } ${ problemId }` : hintId }
					onChange        ={ ( event ) => setPassword( event.target.value ) }
				/>
				<small id={ hintId } className={ styles.hint }>
					{ t( "add.passwordHint" ) }
				</small>
			</div>
			<div className={ styles.panelActions }>
				<Button variant="primary" type="submit">
					{ t( "members.savePassword" ) }
				</Button>
				<Button variant="quiet" type="button" onClick={ onCancel }>
					{ t( "members.cancel" ) }
				</Button>
			</div>
		</form>
	);
}

type RemovePanelProps = { username: string; onCancel: () => void; onRemove: () => void };

function RemovePanel( { username, onCancel, onRemove }: RemovePanelProps ) {
	const t      = useTranslations( "account.accounts.members" );
	const textId = useId();

	function cancelOnEscape( event: KeyboardEvent<HTMLDivElement> ) {
		if ( event.key === "Escape" ) {
			event.preventDefault();
			onCancel();
		}
	}

	return (
		<div className={ styles.memberPanel } role="group" aria-labelledby={ textId } onKeyDown={ cancelOnEscape }>
			<p id={ textId } className={ styles.note }>
				{ t( "removeConfirm", { username } ) }
			</p>
			<div className={ styles.panelActions }>
				<Button variant="dangerConfirm" type="button" autoFocus onClick={ onRemove }>
					{ t( "removeAccount" ) }
				</Button>
				<Button variant="quiet" type="button" onClick={ onCancel }>
					{ t( "cancel" ) }
				</Button>
			</div>
		</div>
	);
}
