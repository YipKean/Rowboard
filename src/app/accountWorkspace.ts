import { isOtherDraftKey } from "@/features/dashboard/persistence/offlineViewDrafts";
import { isUnapprovedWorkingCopy } from "@/features/dashboard/persistence/viewWorkingCopy";
import { forgetWorkspaceCopies } from "@/features/imports/storage";
import { forgetAccountRecords } from "@/features/sources/liveRecordStorage";
import { forgetAccountSourceFields } from "@/features/sources/sourceFieldStorage";
import { forgetScopedKeys } from "@/lib/session/scopedStorage";
import { approvedCleanupEdits, finishCleanup, pendingCleanups } from "@/lib/session/workspaceScope";

/**
 * Removes what this browser cached for one account: views, review data, source fields, saved live
 * records and workspace dataset copies. The device's settings and imports kept only in this browser stay;
 * the account's own imports are hidden until it signs in here again.
 * The cleanup stays recorded until every part succeeds, so a later page load can finish it. Each cleanup spares
 * keys the user did not agree to discard, such as a draft or view edit another tab stored during the sign-out.
 */
export async function clearAccountWorkspace( scope: string ) {
	const clear = async () => {
		if ( !pendingCleanups().includes( scope ) ) {
			return;
		}
		const approved = ( kind: string ) =>
			approvedCleanupEdits( scope ).flatMap( ( edit ) =>
				edit.startsWith( kind ) ? [ edit.slice( kind.length ) ] : []
			);
		const drafts   = approved( "draft:" );
		const working  = approved( "working:" );
		forgetScopedKeys(
			scope,
			( key ) => isOtherDraftKey( key, drafts ) || isUnapprovedWorkingCopy( key, working )
		);
		await Promise.all( [
			forgetAccountRecords( scope ),
			forgetAccountSourceFields( scope ),
			forgetWorkspaceCopies( scope ),
		] );
		finishCleanup( scope );
	};
	if ( typeof navigator !== "undefined" && navigator.locks ) {
		await navigator.locks.request( `general-data-dashboard.cleanup.${ scope }`, clear );
	} else {
		await clear();
	}
}

/** Gate the selected account on its own cleanup. Other accounts can finish in the background. */
export async function finishPendingCleanups( currentScope: string | null ) {
	for ( const scope of pendingCleanups() ) {
		if ( scope !== currentScope ) {
			void clearAccountWorkspace( scope ).catch( () => undefined );
		} else {
			await clearAccountWorkspace( scope );
		}
	}
}
