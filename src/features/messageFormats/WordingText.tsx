import { useTranslations } from "next-intl";
import { sourceKeyLabel } from "@/lib/datasets/fieldDiscovery";
import { isBuiltInField, wordingParts } from "@/lib/messageFormats/wording";
import styles from "./messageFormats.module.css";

/** The names people see for fields. */
export function useFieldLabel() {
	const t = useTranslations( "messageFormats.editor" );
	return ( key: string ) => {
		if ( key === "amount" ) {
			return t( "amount" );
		}
		return key === "merchant" ? t( "merchantValue" ) : sourceKeyLabel( key );
	};
}

/** A wording with its fields drawn as labels. */
export default function WordingText( { wording }: { wording: string } ) {
	const label = useFieldLabel();
	return wordingParts( wording ).map( ( part, index ) =>
		"text" in part ? (
			<span key={ index }>{ part.text }</span>
		) : (
			<span key={ index } className={ styles.field } data-own={ !isBuiltInField( part.field ) }>
				{ label( part.field ) }
			</span>
		)
	);
}
