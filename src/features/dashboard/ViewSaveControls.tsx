"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import styles from "./dashboard.module.css";

/** What saving is doing, Undo view change, and Save view while autosave is off. */
export function ViewSaveControls( {
	statusId,
	status,
	problem,
	dirty,
	automatic,
	canUndo,
	saveDisabled,
	saveBlocked,
	describeSave,
	onUndo,
	onSave,
}: {
	statusId: string;
	status: string;
	// Why the view is not getting saved; empty while all is well.
	problem: string;
	dirty: boolean;
	// Autosave is on for someone who may save.
	automatic: boolean;
	canUndo: boolean;
	saveDisabled: boolean;
	// Another device changed the view, so it is not sent until the user chooses what to keep.
	saveBlocked: boolean;
	describeSave: boolean;
	onUndo: () => void;
	onSave: () => void;
} ) {
	const t = useTranslations( "dashboard.workspace" );
	return (
		<div className={ styles.headerActions }>
			<p
				id            ={ statusId }
				className     ={ styles.saveState }
				data-automatic={ automatic || undefined }
				data-dirty    ={ automatic ? !!problem : dirty }
				role          ={ automatic ? undefined : "status" }
			>
				{ status }
			</p>
			{ /* With autosave on only trouble is read out, not every save. */ }
			{ automatic && (
				<span role="status" className={ styles.visuallyHidden }>
					{ problem }
				</span>
			) }
			<Button
				variant      ="quiet"
				type         ="button"
				className    ={ styles.blockedSave }
				// Kept focusable with nothing left to undo, so the keyboard stays where it was.
				aria-disabled={ !canUndo || undefined }
				onClick      ={ onUndo }
			>
				{ t( "undoViewChange" ) }
			</Button>
			{ !automatic && (
				<Button
					variant         ="primary"
					type            ="button"
					className       ={ styles.blockedSave }
					onClick         ={ onSave }
					disabled        ={ saveDisabled }
					aria-disabled   ={ saveBlocked || undefined }
					aria-describedby={ describeSave ? statusId : undefined }
				>
					{ t( "saveView" ) }
				</Button>
			) }
		</div>
	);
}
