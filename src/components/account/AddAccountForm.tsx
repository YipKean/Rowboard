"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button/Button";
import type { AccountChange, AccountProblem, ManagedRole } from "@/lib/session/accounts";
import styles from "./account.module.css";

type AddAccountFormProps = {
	onAdd: ( username: string, password: string, role: ManagedRole ) => Promise<AccountChange | null>;
};

function _describedBy( ...ids: ( string | false )[] ) {
	return ids.filter( Boolean ).join( " " );
}

/** Username, password and role for a new editor or viewer. Viewer is the default, the smaller role. */
export default function AddAccountForm( { onAdd }: AddAccountFormProps ) {
	const t                         = useTranslations( "account.accounts" );
	const roles                     = useTranslations( "account.roles" );
	const headingId                 = useId();
	const formId                    = useId();
	const errorId                   = useId();
	const usernameRef               = useRef<HTMLInputElement>( null );
	const passwordRef               = useRef<HTMLInputElement>( null );
	const [ username, setUsername ] = useState( "" );
	const [ password, setPassword ] = useState( "" );
	const [ role, setRole ]         = useState<ManagedRole>( "viewer" );
	const [ pending, setPending ]   = useState( false );
	const [ problem, setProblem ]   = useState<AccountProblem | "">( "" );

	async function submit( event: FormEvent<HTMLFormElement> ) {
		event.preventDefault();
		if ( pending ) {
			return;
		}
		setPending( true );
		setProblem( "" );
		const result = await onAdd( username, password, role );
		setPending( false );
		if ( !result ) {
			return;
		}
		if ( !result.ok ) {
			setProblem( result.problem );
			// The disabled button dropped focus; put it on the field the message is about.
			( result.problem === "password" ? passwordRef : usernameRef ).current?.focus();
			return;
		}
		setUsername( "" );
		setPassword( "" );
		usernameRef.current?.focus();
	}

	return (
		<section className={ styles.card } aria-labelledby={ headingId }>
			<h2 id={ headingId }>{ t( "add.title" ) }</h2>
			{ /* POST, so a submit before the script loads never puts the password in the URL. */ }
			<form className={ styles.form } method="post" onSubmit={ submit }>
				<div className={ styles.field }>
					<label htmlFor={ `${ formId }-username` }>{ t( "add.username" ) }</label>
					<input
						ref             ={ usernameRef }
						id              ={ `${ formId }-username` }
						name            ="username"
						type            ="text"
						autoComplete    ="off"
						autoCapitalize  ="none"
						spellCheck      ={ false }
						required
						value           ={ username }
						aria-describedby={ _describedBy( `${ formId }-username-hint`, problem && errorId ) }
						onChange        ={ ( event ) => setUsername( event.target.value ) }
					/>
					<small id={ `${ formId }-username-hint` } className={ styles.hint }>
						{ t( "add.usernameHint" ) }
					</small>
				</div>
				<div className={ styles.field }>
					<label htmlFor={ `${ formId }-password` }>{ t( "add.password" ) }</label>
					<input
						ref             ={ passwordRef }
						id              ={ `${ formId }-password` }
						name            ="password"
						type            ="password"
						autoComplete    ="new-password"
						required
						value           ={ password }
						aria-describedby={ _describedBy( `${ formId }-password-hint`, problem && errorId ) }
						onChange        ={ ( event ) => setPassword( event.target.value ) }
					/>
					<small id={ `${ formId }-password-hint` } className={ styles.hint }>
						{ t( "add.passwordHint" ) }
					</small>
				</div>
				<label className={ styles.field }>
					<span>{ t( "add.role" ) }</span>
					<select
						name    ="role"
						value   ={ role }
						onChange={ ( event ) => setRole( event.target.value as ManagedRole ) }
					>
						<option value="viewer">{ roles( "viewer" ) }</option>
						<option value="editor">{ roles( "editor" ) }</option>
					</select>
				</label>
				<div id={ errorId } role="alert">
					{ problem && <p className={ styles.error }>{ t( `problems.${ problem }` ) }</p> }
				</div>
				<Button
					className={ styles.submit }
					variant  ="primary"
					type     ="submit"
					disabled ={ pending }
					aria-busy={ pending }
				>
					{ pending ? t( "add.adding" ) : t( "add.submit" ) }
				</Button>
			</form>
		</section>
	);
}
