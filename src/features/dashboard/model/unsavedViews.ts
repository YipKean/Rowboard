import type { DashboardViewConfig } from "@/lib/dashboard/contracts";

/**
 * Whether reloading would lose a view edit: a draft with no saved view, or one that differs from it both as
 * written and after field cleanup. A difference that only the cleanup makes is not an edit.
 */
export function losesViewEdits(
	drafts: readonly DashboardViewConfig[],
	saved: readonly DashboardViewConfig[],
	cleanUp: ( view: DashboardViewConfig ) => DashboardViewConfig
): boolean {
	return drafts.some( ( draft ) => {
		const stored = saved.find( ( view ) => view.id === draft.id );
		if ( !stored ) {
			return true;
		}
		const text   = JSON.stringify( stored );
		return JSON.stringify( draft ) !== text && JSON.stringify( cleanUp( draft ) ) !== text;
	} );
}
