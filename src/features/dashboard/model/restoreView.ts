import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import { newId } from "@/lib/newId";
import { withNewItemIds } from "./viewItems";
import { sameView } from "./viewStructure";

/** What this page has under a kept view's id. */
export type ViewsHere = {
	// This page's draft, and the saved view or stand-in it is shown against.
	draft?: DashboardViewConfig;
	shown?: DashboardViewConfig;
	// The saved view, never a stand-in.
	saved?: DashboardViewConfig;
	// A saved view this device cannot open holds the id.
	hidden: boolean;
};

/**
 * True when a kept view can come back under its own id without overwriting anything: this page has no other
 * edit of it, and the saved view is still the one it was edited from, or it had none and the id is free.
 */
export function restoresInPlace( base: DashboardViewConfig | null, here: ViewsHere ) {
	const edited = !!here.draft && !( here.shown && sameView( here.draft, here.shown ) );
	if ( edited || here.hidden ) {
		return false;
	}
	return base ? sameView( here.saved, base ) : !here.saved;
}

/** The view as a new one, beside whatever holds its id now. */
export function asNewView( view: DashboardViewConfig, name: string ): DashboardViewConfig {
	return { ...view, id: newId( "view" ), name, items: withNewItemIds( view.items, newId ) };
}
