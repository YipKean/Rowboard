import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import buttonStyles from "@/components/ui/button/button.module.css";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import type { BuiltInSet } from "@/lib/messageFormats/builtInSets";
import { compareRecentFormats } from "@/lib/messageFormats/comparison";
import { allFormats, type FormatDocument } from "@/lib/messageFormats/document";
import type { RecentMessage } from "@/lib/messageFormats/recentMessages";
import { wordingFields } from "@/lib/messageFormats/wording";
import styles from "./messageFormats.module.css";
import { ResultFacts, useResultFacts } from "./ResultFacts";
import WordingText from "./WordingText";

type Row = ReturnType<typeof compareRecentFormats>["rows"][number];

/** What one release reads from a message. */
function Reading( {
	title,
	winner,
	sets,
}: {
	title: string;
	winner: Row["before"];
	sets: readonly BuiltInSet[];
} ) {
	const t       = useTranslations( "messageFormats.comparison" );
	const factsOf = useResultFacts();

	function body() {
		if ( !winner ) {
			return <p>{ t( "none" ) }</p>;
		}
		if ( winner.kind === "built-in" ) {
			const setId = winner.id.split( "." )[ 0 ];
			const set   = sets.find( ( item ) => item.id === setId )?.name ?? setId;
			return <p>{ t( "builtInFormat", { set } ) }</p>;
		}
		return (
			<>
				<p>
					<WordingText wording={ winner.wording } />
				</p>
				<ResultFacts facts={ factsOf( winner.result ) } />
			</>
		);
	}

	return (
		<div className={ styles.reading }>
			<strong>{ title }</strong>
			{ body() }
		</div>
	);
}

function Messages( { rows, sets }: { rows: readonly Row[]; sets: readonly BuiltInSet[] } ) {
	const t = useTranslations( "messageFormats.comparison" );
	return (
		<ul className={ styles.compared }>
			{ rows.map( ( { message, before, after, changed } ) => (
				<li key={ message.id }>
					<SettingsDisclosure
						className={ styles.comparedRow }
						title    ={
							<span className={ styles.comparedTitle }>
								<span className={ styles.status } data-changed={ changed }>
									{ changed ? t( "changed" ) : t( "same" ) }
								</span>
								<span>{ message.title }</span>
								<small>{ message.appName }</small>
							</span>
						}
					>
						<div className={ styles.comparedBody }>
							<div className={ styles.quote }>
								{ [ ...new Set( [ message.bigText, message.text ] ) ].filter( Boolean ).join( "\n" ) }
							</div>
							<div className={ styles.pair }>
								<Reading title={ t( "old" ) } winner={ before } sets={ sets } />
								<Reading title={ t( "current" ) } winner={ after } sets={ sets } />
							</div>
						</div>
					</SettingsDisclosure>
				</li>
			) ) }
		</ul>
	);
}

export default function FormatComparison( {
	document,
	messages,
	sets,
}: {
	document: FormatDocument;
	messages: readonly RecentMessage[];
	sets: readonly BuiltInSet[];
} ) {
	const t                 = useTranslations( "messageFormats.comparison" );
	// Comparing waits until the panel is first opened, and the rows stay while it closes.
	const [ seen, setSeen ] = useState( false );
	const { skipped, rows } = useMemo(
		() => ( seen ? compareRecentFormats( document, messages ) : { skipped: [], rows: [] } ),
		[ seen, document, messages ]
	);
	if ( !allFormats( document ).some( ( f ) => wordingFields( f.wording ).includes( "amount" ) ) ) {
		return null;
	}
	const changed           = rows.filter( ( row ) => row.changed );
	const same              = rows.filter( ( row ) => !row.changed );

	function verdict() {
		if ( !rows.length ) {
			return t( "empty" );
		}
		return changed.length
			? t( "different", { changed: changed.length, count: rows.length } )
			: t( "allSame", { count: rows.length } );
	}

	function open( isOpen: boolean ) {
		if ( isOpen ) {
			setSeen( true );
		}
	}

	return (
		<SettingsDisclosure className={ styles.compare } title={ t( "title" ) } onOpenChange={ open }>
			{ seen && (
				<div className={ styles.compareBody }>
					<p className={ styles.hint }>{ t( "note" ) }</p>
					<div className={ styles.compareTop }>
						<strong>{ verdict() }</strong>
						<a
							className={ `${ buttonStyles.button } ${ buttonStyles.secondary }` }
							download ="rowboard-formats-v1.json"
							href     ={
								"data:application/json;charset=utf-8," +
								encodeURIComponent( JSON.stringify( document ) )
							}
						>
							{ t( "backup" ) }
						</a>
					</div>
					{ skipped.length > 0 && (
						<div className={ styles.introduced }>
							<p>{ t( "skipped" ) }</p>
							{ skipped.map( ( format ) => (
								<p key={ format.id }>
									<WordingText wording={ format.wording } />
								</p>
							) ) }
						</div>
					) }
					{ changed.length > 0 && <Messages rows={ changed } sets={ sets } /> }
					{ same.length > 0 && (
						<SettingsDisclosure
							className={ styles.unchanged }
							title    ={ t( "showSame", { count: same.length } ) }
						>
							<Messages rows={ same } sets={ sets } />
						</SettingsDisclosure>
					) }
				</div>
			) }
		</SettingsDisclosure>
	);
}
