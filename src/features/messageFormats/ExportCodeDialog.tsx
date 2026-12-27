import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import type { MessageFormat } from "@/lib/messageFormats/document";
import { codePack, codeRule, codeText } from "@/lib/messageFormats/exportCode";
import { wordingFields, type CustomFields } from "@/lib/messageFormats/wording";
import styles from "./messageFormats.module.css";

export default function ExportCodeDialog( {
	format,
	fields,
	opener,
	onClose,
}: {
	format: MessageFormat;
	fields: CustomFields;
	opener: HTMLElement;
	onClose: () => void;
} ) {
	const t                     = useTranslations( "messageFormats.export" );
	const [ copied, setCopied ] = useState<"copy" | "copied" | "copyFailed">( "copy" );
	const money                 = wordingFields( format.wording ).includes( "amount" );
	const code                  = money ? format.wording : codeText( codeRule( format, fields ) );

	async function copy() {
		try {
			await navigator.clipboard.writeText( code );
			setCopied( "copied" );
		} catch {
			// Plain HTTP on the local network has no clipboard.
			setCopied( "copyFailed" );
		}
	}

	return (
		<Modal
			title  ={ t( "title" ) }
			opener ={ opener }
			onClose={ onClose }
			footer ={
				<>
					<Button onClick={ onClose }>{ t( "close" ) }</Button>
					<Button variant="primary" data-modal-focus onClick={ copy }>
						{ t( money && copied === "copy" ? "copyWording" : copied ) }
					</Button>
				</>
			}
		>
			<div className={ styles.export }>
				<p>{ money ? t( "strict" ) : t( "intro", codePack( format ) ) }</p>
				{ format.from.packageName && <p>{ t( "app" ) }</p> }
				<pre tabIndex={ 0 }>{ code }</pre>
				{ !money && <p>{ t( "example" ) }</p> }
			</div>
		</Modal>
	);
}
