import { compileWording } from "@/lib/messageFormats/match";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import type { MessageFormat } from "@/lib/messageFormats/document";
import { MAX_FIELDS, MAX_WORDING, wordingFields } from "@/lib/messageFormats/wording";
import styles from "./messageFormats.module.css";
import WordingText from "./WordingText";

export type CardActions = {
	onEdit: ( format: MessageFormat, opener: HTMLElement ) => void;
	onRemove: ( format: MessageFormat, opener: HTMLElement ) => void;
	onExport: ( format: MessageFormat, opener: HTMLElement ) => void;
};

function useFacts( format: MessageFormat, reads: number | null, appName: string | null ) {
	const t       = useTranslations( "messageFormats" );
	const problem = compileWording( format.wording, {}, format.currency ).problem;
	if ( problem ) {
		const max = problem === "tooLong" ? MAX_WORDING : MAX_FIELDS;
		return [ t( "card.broken", { problem: t( `wording.${ problem }`, { max } ) } ) ];
	}
	const fields  = wordingFields( format.wording );
	return [
		fields.includes( "amount" ) && t( format.currency ? "card.bare" : "card.printed" ),
		fields.includes( "amount" ) && t( `direction.${ format.direction ?? "debit" }` ),
		format.merchant && !fields.includes( "merchant" ) && t( "card.merchant", { merchant: format.merchant } ),
		appName && t( "card.onlyApp", { app: appName } ),
		reads !== null && ( reads > 0 ? t( "card.reads", { count: reads } ) : t( "card.readsNone" ) ),
	].filter( ( fact ) => typeof fact === "string" );
}

export default function FormatCard( {
	format,
	reads,
	appName,
	canEdit,
	onEdit,
	onRemove,
	onExport,
}: CardActions & {
	format: MessageFormat;
	/** How many recent messages it reads, or null when none have arrived to count. */
	reads: number | null;
	appName: string | null;
	canEdit: boolean;
} ) {
	const t           = useTranslations( "messageFormats.card" );
	const { wording } = format;
	const facts       = useFacts( format, reads, appName );
	return (
		<article
			className  ={ styles.card }
			data-broken={ compileWording( wording, {}, format.currency ).problem !== null }
		>
			<div className={ styles.cardTop }>
				<p className={ styles.wording }>
					<WordingText wording={ wording } />
				</p>
				{ canEdit && (
					<div className={ styles.cardActions }>
						<Button
							iconOnly
							variant           ="quiet"
							aria-label        ={ t( "edit", { wording } ) }
							data-format-opener={ `format:${ format.id }` }
							onClick           ={ ( event ) => onEdit( format, event.currentTarget ) }
						>
							<ActionIcon action="edit" />
						</Button>
						<Button
							iconOnly
							variant   ="destructive"
							aria-label={ t( "remove", { wording } ) }
							onClick   ={ ( event ) => onRemove( format, event.currentTarget ) }
						>
							<ActionIcon action="delete" />
						</Button>
					</div>
				) }
			</div>
			<div className={ styles.cardFoot }>
				<p>{ facts.join( " · " ) }</p>
				<Button
					variant   ="quiet"
					aria-label={ t( "exportNamed", { wording } ) }
					disabled  ={ compileWording( wording, {}, format.currency ).problem !== null }
					onClick   ={ ( event ) => onExport( format, event.currentTarget ) }
				>
					{ t( "export" ) }
				</Button>
			</div>
		</article>
	);
}
