"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button/Button";
import { signIn, type SignInResult } from "@/lib/session/session";
import styles from "./account.module.css";
import { useSession } from "./useSession";

type LoginError = Exclude<SignInResult, "ok">;

/** The sign-in page body. `next` is already a same-origin path. */
export default function LoginForm( { next }: { next: string } ) {
	const t                         = useTranslations( "account" );
	const [ session ]               = useSession();
	const headingId                 = useId();
	const errorId                   = useId();
	const [ username, setUsername ] = useState( "" );
	const [ password, setPassword ] = useState( "" );
	const [ pending, setPending ]   = useState( false );
	const [ error, setError ]       = useState<LoginError | "">( "" );

	async function submit( event: FormEvent<HTMLFormElement> ) {
		event.preventDefault();
		if ( pending ) {
			return;
		}
		setPending( true );
		setError( "" );
		const result = await signIn( username, password );
		if ( result === "ok" ) {
			// A full load, so every sync on the dashboard starts with the new session.
			window.location.assign( next );
			return;
		}
		setPending( false );
		setError( result );
	}

	function errorText( value: LoginError ) {
		if ( typeof value === "object" ) {
			return t( "login.errors.limited", { minutes: Math.ceil( value.limited / 60 ) } );
		}
		return t( `login.errors.${ value }` );
	}

	return (
		<main className={ styles.page }>
			<section className={ styles.card } aria-labelledby={ headingId }>
				<p className={ styles.kicker }>{ t( "login.identity" ) }</p>
				<h1 id={ headingId }>{ t( "login.title" ) }</h1>
				{ session.status === "off" && (
					<>
						<p className={ styles.note }>{ t( "login.off" ) }</p>
						{ /* eslint-disable-next-line @next/next/no-html-link-for-pages -- a page load, so Back from the dashboard can warn */ }
						<a className={ styles.backLink } href="/">
							{ t( "login.back" ) }
						</a>
					</>
				) }
				{ session.status === "signedIn" && (
					<>
						<p className={ styles.note }>
							{ t( "login.signedInAs", {
								username: session.username,
								role: t( `roles.${ session.role }` ),
							} ) }
						</p>
						{ /* eslint-disable-next-line @next/next/no-html-link-for-pages -- a page load, so Back from the dashboard can warn */ }
						<a className={ styles.backLink } href="/">
							{ t( "login.back" ) }
						</a>
					</>
				) }
				{ session.status !== "off" && session.status !== "signedIn" && (
					// POST, so a submit before the script loads never puts the password in the URL.
					<form className={ styles.form } method="post" onSubmit={ submit }>
						<label className={ styles.field }>
							<span>{ t( "login.username" ) }</span>
							<input
								name            ="username"
								type            ="text"
								autoComplete    ="username"
								autoCapitalize  ="none"
								spellCheck      ={ false }
								required
								value           ={ username }
								aria-describedby={ error ? errorId : undefined }
								onChange        ={ ( event ) => setUsername( event.target.value ) }
							/>
						</label>
						<label className={ styles.field }>
							<span>{ t( "login.password" ) }</span>
							<input
								name            ="password"
								type            ="password"
								autoComplete    ="current-password"
								required
								value           ={ password }
								aria-describedby={ error ? errorId : undefined }
								onChange        ={ ( event ) => setPassword( event.target.value ) }
							/>
						</label>
						<div id={ errorId } role="alert">
							{ error && <p className={ styles.error }>{ errorText( error ) }</p> }
						</div>
						<Button variant="primary" type="submit" disabled={ pending } aria-busy={ pending }>
							{ pending ? t( "login.signingIn" ) : t( "login.signIn" ) }
						</Button>
						<p className={ styles.help }>
							{ t.rich( "login.help", { code: ( chunks ) => <code>{ chunks }</code> } ) }
						</p>
					</form>
				) }
			</section>
		</main>
	);
}
