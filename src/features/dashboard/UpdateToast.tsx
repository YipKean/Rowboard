import { useTranslations } from "next-intl";
import { useRef, type FocusEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { APP_VERSION, ROWBOARD_UPSTREAM_URL } from "@/lib/version/version";
import { useNewRelease } from "./controllers/useNewRelease";
import styles from "./updateToast.module.css";

export default function UpdateToast( {
	contentInset,
	fallbackFocus,
}: {
	contentInset: string;
	fallbackFocus: RefObject<HTMLDivElement | null>;
} ) {
	const t                    = useTranslations( "dashboard.update" );
	const { version, dismiss } = useNewRelease();
	const previousFocus        = useRef<HTMLElement | null>( null );

	function rememberFocus( event: FocusEvent<HTMLDivElement> ) {
		const from = event.relatedTarget;
		if ( from instanceof HTMLElement && !event.currentTarget.contains( from ) ) {
			previousFocus.current = from;
		}
	}

	function close( event: React.MouseEvent<HTMLButtonElement> ) {
		if ( document.activeElement === event.currentTarget ) {
			previousFocus.current?.focus( { preventScroll: true } );
			if ( document.activeElement === event.currentTarget ) {
				fallbackFocus.current?.focus( { preventScroll: true } );
			}
		}
		dismiss();
	}

	return (
		<>
			<div className={ styles.status } role="status">
				{ version && t( "available", { version, installed: APP_VERSION } ) }
			</div>
			{ version && (
				<div
					className           ={ `${ contentInset } ${ styles.inset }` }
					onFocus             ={ rememberFocus }
					data-update-reminder=""
				>
					<div className={ styles.notice }>
						<div className={ styles.message }>
							<strong>{ t( "available", { version, installed: APP_VERSION } ) }</strong>
							<p>{ t( "guidance" ) }</p>
							<div className={ styles.links }>
								<a href={ `${ ROWBOARD_UPSTREAM_URL }/tags` }>{ t( "tags" ) }</a>
								<a href={ `${ ROWBOARD_UPSTREAM_URL }/releases` }>{ t( "notes" ) }</a>
								<a href={ `${ ROWBOARD_UPSTREAM_URL }#upgrade-rowboard` }>{ t( "guide" ) }</a>
							</div>
						</div>
						<Button variant="quiet" iconOnly aria-label={ t( "dismiss" ) } onClick={ close }>
							<ActionIcon action="close" />
						</Button>
					</div>
				</div>
			) }
		</>
	);
}
