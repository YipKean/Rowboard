"use client";
import { useTranslations } from "next-intl";

export default function ErrorPage( { reset }: { reset: () => void } ) {
	const t = useTranslations( "common.application" );
	return (
		<main>
			<h1>{ t( "unavailable" ) }</h1>
			<p>{ t( "tryAgain" ) }</p>
			<button onClick={ reset }>{ t( "retry" ) }</button>
		</main>
	);
}
