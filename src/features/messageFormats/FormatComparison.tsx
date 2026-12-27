import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { compareRecentFormats } from "@/lib/messageFormats/comparison";
import { allFormats, type FormatDocument } from "@/lib/messageFormats/document";
import type { RecentMessage } from "@/lib/messageFormats/recentMessages";
import { wordingFields } from "@/lib/messageFormats/wording";

function describe( winner: ReturnType<typeof compareRecentFormats>["rows"][number]["before"] ) {
	if ( !winner ) {
		return null;
	}
	return winner.kind === "format"
		? winner.wording + " [" + winner.id + "] - " + JSON.stringify( winner.result )
		: winner.id;
}
export default function FormatComparison( {
	document,
	messages,
}: {
	document: FormatDocument;
	messages: readonly RecentMessage[];
} ) {
	const t                 = useTranslations( "messageFormats.comparison" );
	const [ open, setOpen ] = useState( false );
	const { skipped, rows } = useMemo(
		() => ( open ? compareRecentFormats( document, messages ) : { skipped: [], rows: [] } ),
		[ open, document, messages ]
	);
	if ( !allFormats( document ).some( ( f ) => wordingFields( f.wording ).includes( "amount" ) ) ) {
		return null;
	}
	return (
		<details onToggle={ ( event ) => setOpen( event.currentTarget.open ) } style={ { overflowWrap: "anywhere" } }>
			<summary>{ t( "title" ) }</summary>
			<p>{ t( "note" ) }</p>
			{ open && (
				<a
					download="rowboard-formats-v1.json"
					href    ={
						"data:application/json;charset=utf-8," + encodeURIComponent( JSON.stringify( document ) )
					}
				>
					{ t( "backup" ) }
				</a>
			) }
			{ !messages.length && <p>{ t( "empty" ) }</p> }
			{ skipped.length > 0 && (
				<p>
					{ t( "skipped" ) }{ " " }
					{ skipped.map( ( format ) => format.wording + " [" + format.id + "]" ).join( "; " ) }
				</p>
			) }
			{ rows.map( ( { message, before, after, changed } ) => (
				<details key={ message.id }>
					<summary>
						{ changed ? t( "changed" ) : t( "same" ) } · { message.appName } · { message.title }
					</summary>
					<p>{ message.bigText }</p>
					<p>{ message.text }</p>
					<p>
						{ t( "old" ) } · { describe( before ) ?? t( "none" ) }
					</p>
					<p>
						{ t( "current" ) } · { describe( after ) ?? t( "none" ) }
					</p>
				</details>
			) ) }
		</details>
	);
}
