"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
	addAccount,
	changeRole,
	fetchAccounts,
	removeAccount,
	resetPassword,
	type AccountChange,
	type AccountProblem,
	type AccountSummary,
	type ManagedRole,
} from "@/lib/session/accounts";
import styles from "./account.module.css";
import AccountMember, { type MemberAction } from "./AccountMember";
import AddAccountForm from "./AddAccountForm";

// Keyed by createdAt as well, so a step opened on an account that is removed and created again
// elsewhere does not stay open on the new one.
type OpenStep = { username: string; createdAt: string; action: MemberAction };

type AccountsManagerProps = { owner: string; onAccessChanged: () => void };

function _isStepFor( step: OpenStep | null, account: AccountSummary ) {
	return step?.username === account.username && step.createdAt === account.createdAt;
}

function _openAction( step: OpenStep | null, account: AccountSummary ) {
	return step && _isStepFor( step, account ) ? step.action : null;
}

function _accessEnded( problem: AccountProblem ) {
	return problem === "signedOut" || problem === "forbidden";
}

/** The owner's account list and the form to add one. Every change reloads the list from the server. */
export default function AccountsManager( { owner, onAccessChanged }: AccountsManagerProps ) {
	const t                               = useTranslations( "account.accounts" );
	const headingId                       = useId();
	const problemId                       = useId();
	const headingRef                      = useRef<HTMLHeadingElement>( null );
	const openerRef                       = useRef<HTMLButtonElement | null>( null );
	const [ pending, setPending ]         = useState( false );
	const latestReadRef                   = useRef( 0 );
	const [ accounts, setAccounts ]       = useState<AccountSummary[] | null>( null );
	const [ step, setStep ]               = useState<OpenStep | null>( null );
	const [ done, setDone ]               = useState( "" );
	const [ problem, setProblem ]         = useState<AccountProblem | "">( "" );
	// Kept apart from `problem`, so a list read finishing after a refused change cannot clear its message.
	const [ loadProblem, setLoadProblem ] = useState<AccountProblem | "">( "" );

	// Only the newest read is applied, so a slow earlier read cannot bring back a removed account.
	const reload = useCallback( () => {
		const read = ++latestReadRef.current;
		void fetchAccounts().then( ( result ) => {
			if ( read !== latestReadRef.current ) {
				return;
			}
			if ( !result.ok ) {
				setLoadProblem( result.problem );
				if ( _accessEnded( result.problem ) ) {
					onAccessChanged();
				}
				return;
			}
			setLoadProblem( "" );
			setAccounts( result.accounts );
			setStep( ( current ) =>
				result.accounts.some( ( account ) => _isStepFor( current, account ) ) ? current : null
			);
		} );
	}, [ onAccessChanged ] );

	// Read again when the tab is shown, so changes made in another tab appear.
	useEffect( () => {
		function reloadWhenShown() {
			if ( document.visibilityState === "visible" ) {
				reload();
			}
		}
		reload();
		document.addEventListener( "visibilitychange", reloadWhenShown );
		return () => {
			latestReadRef.current++;
			document.removeEventListener( "visibilitychange", reloadWhenShown );
		};
	}, [ reload ] );

	// One change at a time. Null when another is still out.
	async function perform( change: () => Promise<AccountChange> ): Promise<AccountChange | null> {
		if ( pending ) {
			return null;
		}
		setPending( true );
		setDone( "" );
		setProblem( "" );
		const result = await change();
		// Re-enable the controls before the caller returns focus to a field or opener.
		flushSync( () => setPending( false ) );
		if ( result.ok || result.problem === "missing" ) {
			reload();
		}
		if ( !result.ok && _accessEnded( result.problem ) ) {
			onAccessChanged();
		}
		return result;
	}

	function report( result: AccountChange | null, doneText: string ) {
		if ( !result ) {
			return false;
		}
		if ( !result.ok ) {
			setProblem( result.problem );
			return false;
		}
		setDone( doneText );
		return true;
	}

	async function add( username: string, password: string, role: ManagedRole ) {
		const result = await perform( () => addAccount( username, password, role ) );
		if ( result?.ok ) {
			setDone( t( "done.added", { username: username.trim().toLowerCase(), role } ) );
		}
		return result;
	}

	async function switchRole( account: AccountSummary ) {
		const button            = document.activeElement;
		const role: ManagedRole = account.role === "editor" ? "viewer" : "editor";
		report(
			await perform( () => changeRole( account, role ) ),
			t( "done.role", { username: account.username, role } )
		);
		if ( button instanceof HTMLButtonElement && document.activeElement === document.body ) {
			button.focus();
		}
	}

	function openStep( account: AccountSummary, action: MemberAction, opener: HTMLButtonElement ) {
		openerRef.current = opener;
		setDone( "" );
		setProblem( "" );
		setStep( { username: account.username, createdAt: account.createdAt, action } );
	}

	function closeStep() {
		if ( pending ) {
			return;
		}
		setStep( null );
		openerRef.current?.focus();
	}

	async function reset( account: AccountSummary, password: string ) {
		const result = await perform( () => resetPassword( account, password ) );
		if ( report( result, t( "done.reset", { username: account.username } ) ) ) {
			closeStep();
		}
	}

	async function remove( account: AccountSummary ) {
		const result = await perform( () => removeAccount( account ) );
		if ( report( result, t( "done.removed", { username: account.username } ) ) ) {
			setStep( null );
			// The row and its buttons are gone; the heading always exists.
			headingRef.current?.focus();
		}
	}

	const shownProblem = problem || loadProblem;

	return (
		<fieldset
			className ={ styles.management }
			disabled  ={ pending }
			aria-busy ={ pending }
			aria-label={ t( "title" ) }
		>
			<AddAccountForm onAdd={ add } />
			<section className={ styles.card } aria-labelledby={ headingId }>
				<h2 id={ headingId } ref={ headingRef } tabIndex={ -1 }>
					{ t( "members.title" ) }
				</h2>
				<div role="status">{ done && <p className={ styles.done }>{ done }</p> }</div>
				<div id={ problemId } role="alert">
					{ shownProblem && <p className={ styles.error }>{ t( `problems.${ shownProblem }` ) }</p> }
				</div>
				{ accounts === null && !shownProblem && <p className={ styles.note }>{ t( "loading" ) }</p> }
				{ accounts && (
					<ul className={ styles.memberList }>
						{ accounts.map( ( account ) => (
							<AccountMember
								key         ={ `${ account.username }@${ account.createdAt }` }
								account     ={ account }
								isYou       ={ account.username === owner }
								open        ={ _openAction( step, account ) }
								problemId   ={ problem ? problemId : undefined }
								onSwitchRole={ () => switchRole( account ) }
								onOpen      ={ ( action, opener ) => openStep( account, action, opener ) }
								onCancel    ={ closeStep }
								onReset     ={ ( password ) => reset( account, password ) }
								onRemove    ={ () => remove( account ) }
							/>
						) ) }
					</ul>
				) }
			</section>
		</fieldset>
	);
}
