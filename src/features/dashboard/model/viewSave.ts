// What a save or delete of one view does to the newest saved document. Pure: the document is the complete one,
// with the views this device cannot open, and only the view being written is ever changed in it.
import {
	DASHBOARD_CONFIG_VERSION,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import { sameView } from "./viewStructure";

export type SaveConflict = "changed" | "deleted" | "idTaken";

export type ViewSave = {
	view: DashboardViewConfig;
	// The saved view this edit started from; null for a view that had none.
	base: DashboardViewConfig | null;
	// An earlier submission of this view whose answer never arrived, so the server may hold it.
	sent?: DashboardViewConfig;
	// Views the page shows that were never saved. They are written with the first view a device can open.
	standIns: DashboardViewConfig[];
};

export type SaveDecision =
	| { kind: "acknowledged" }
	| { kind: "write"; config: DashboardConfig }
	| { kind: "conflict"; reason: SaveConflict };

export type ViewRemoval = {
	id: string;
	// The saved view the user saw when they confirmed.
	seen: DashboardViewConfig;
	// The view to make the saved active one, when it is still there.
	preferred?: string;
};

export type DeleteDecision =
	{ kind: "gone" | "changed" | "last" } | { kind: "write"; config: DashboardConfig };

type CanOpen = ( view: DashboardViewConfig ) => boolean;

/** `views` with `view` in its own place, or at the end when its id is new. */
export function withView( views: DashboardViewConfig[], view: DashboardViewConfig ): DashboardViewConfig[] {
	return views.some( ( item ) => item.id === view.id )
		? views.map( ( item ) => ( item.id === view.id ? view : item ) )
		: [ ...views, view ];
}

export function decideViewSave(
	latest: DashboardConfig | null,
	save: ViewSave,
	canOpen: CanOpen
): SaveDecision {
	const { view } = save;
	const views    = latest?.views ?? [];
	const current  = views.find( ( item ) => item.id === view.id );
	if ( current && sameView( current, view ) ) {
		return { kind: "acknowledged" };
	}
	const reason   = _conflict( current, save );
	if ( reason ) {
		return { kind: "conflict", reason };
	}
	const standIns = views.some( canOpen )
		? []
		: save.standIns.filter( ( standIn ) => !views.some( ( item ) => item.id === standIn.id ) );
	return {
		kind: "write",
		config: {
			version: DASHBOARD_CONFIG_VERSION,
			activeViewId: view.id,
			views: withView( [ ...views, ...standIns ], view ),
		},
	};
}

function _conflict( current: DashboardViewConfig | undefined, { base, sent }: ViewSave ): SaveConflict | null {
	if ( !current ) {
		return base ? "deleted" : null;
	}
	if ( [ base, sent ].some( ( known ) => known && sameView( current, known ) ) ) {
		return null;
	}
	return base ? "changed" : "idTaken";
}

/** `gone`: already deleted. `last`: no other saved view this device can open would be left. */
export function decideViewDelete(
	latest: DashboardConfig | null,
	{ id, seen, preferred }: ViewRemoval,
	canOpen: CanOpen
): DeleteDecision {
	const current = latest?.views.find( ( view ) => view.id === id );
	if ( !latest || !current ) {
		return { kind: "gone" };
	}
	if ( !sameView( current, seen ) ) {
		return { kind: "changed" };
	}
	const views   = latest.views.filter( ( view ) => view.id !== id );
	const usable  = views.filter( canOpen );
	if ( !usable.length ) {
		return { kind: "last" };
	}
	const active  = [ preferred, latest.activeViewId ].find( ( wanted ) =>
		usable.some( ( view ) => view.id === wanted )
	);
	return { kind: "write", config: { ...latest, activeViewId: active ?? usable[ 0 ].id, views } };
}

/** A save that just succeeded: the draft `captured` for view `from` was written as `saved`. */
export type WrittenView = { from: string; captured: DashboardViewConfig; saved: DashboardViewConfig };

/**
 * The page's drafts once `shown` are the saved views. An edited draft stays as it is, even when its saved view
 * is gone; every other draft follows the saved views.
 */
export function adoptedDrafts(
	drafts: Readonly<Record<string, DashboardViewConfig>>,
	shown: readonly DashboardViewConfig[],
	edited: ( id: string ) => boolean,
	written?: WrittenView
): Record<string, DashboardViewConfig> {
	const current = written ? _withWritten( drafts, written ) : drafts;
	const next    = Object.fromEntries(
		shown.map( ( view ) => {
			// An unchanged draft stays the same object, so what is on screen is not drawn again.
			const mine = current[ view.id ];
			const kept = !!mine && ( edited( view.id ) || JSON.stringify( mine ) === JSON.stringify( view ) );
			return [ view.id, kept ? mine : view ];
		} )
	);
	for ( const [ id, draft ] of Object.entries( current ) ) {
		if ( !next[ id ] && edited( id ) ) {
			next[ id ] = draft;
		}
	}
	return next;
}

// Only the generation that was sent becomes the saved form. A newer edit stays, under the id it was saved as.
function _withWritten(
	drafts: Readonly<Record<string, DashboardViewConfig>>,
	{ from, captured, saved }: WrittenView
) {
	const { [ from ]: current, ...others } = drafts;
	if ( !current ) {
		return drafts;
	}
	const sent                             = current === captured || sameView( current, captured );
	return { ...others, [ saved.id ]: sent ? saved : { ...current, id: saved.id } };
}
