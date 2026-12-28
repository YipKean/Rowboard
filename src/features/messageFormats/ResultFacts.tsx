import { useTranslations } from "next-intl";
import type { FormatResult } from "@/lib/messageFormats/apply";
import styles from "./messageFormats.module.css";
import { useFieldLabel } from "./WordingText";

/** What a format reads from a message, as names and values. */
export function useResultFacts() {
	const t         = useTranslations( "messageFormats.editor" );
	const direction = useTranslations( "messageFormats.direction" );
	const label     = useFieldLabel();
	return ( result: FormatResult ) => {
		const facts: [string, string | number][] = [];
		if ( result.amount !== null ) {
			facts.push( [ t( "amount" ), `${ result.currency } ${ result.amount }` ] );
			facts.push( [ t( "direction" ), direction( result.direction ?? "none" ) ] );
		}
		if ( result.merchant ) {
			facts.push( [ t( "merchantValue" ), result.merchant ] );
		}
		return [
			...facts,
			...Object.entries( result.values ).map(
				( [ key, value ] ) => [ label( key ), value ] as [string, string | number]
			),
		];
	};
}

export function ResultFacts( { facts }: { facts: readonly [string, string | number][] } ) {
	return (
		<dl className={ styles.facts }>
			{ facts.map( ( [ name, value ] ) => (
				<div key={ name }>
					<dt>{ name }</dt>
					<dd>{ value }</dd>
				</div>
			) ) }
		</dl>
	);
}
