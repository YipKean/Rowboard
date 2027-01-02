// The live sources a server offers beside its first one. The server reads them from LIVE_SOURCES,
// addresses included; the browser gets IDs and labels only.
export type LiveSource = { id: string; label: string };

/** The source at RECEIVER_URL. Saved live records name it, so it never changes. */
export const FIRST_SOURCE_ID         = "configured-notification-receiver";
export const DEMO_SOURCE_ID          = "bundled-demo";
/** The made-up spending records, which only a public demo lists. */
export const DEMO_SPENDING_SOURCE_ID = "demo-spending-records";
export const MAX_LIVE_SOURCES        = 10;

const MAX_LABEL = 80;
const ID        = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TAKEN_IDS = new Set( [ FIRST_SOURCE_ID, DEMO_SOURCE_ID, DEMO_SPENDING_SOURCE_ID ] );

export function isLiveSourceId( value: unknown ): value is string {
	return typeof value === "string" && ID.test( value ) && !TAKEN_IDS.has( value );
}

export function isLiveSourceLabel( value: unknown ): value is string {
	return typeof value === "string" && value.trim() !== "" && value.length <= MAX_LABEL;
}

/** Views, review data and discovered fields are saved under this ID, so a source's ID is permanent. */
export function liveDatasetId( sourceId: string ) {
	return `notifications-${ sourceId }`;
}

/** The list as the browser received or stored it, or null when any of it is not valid. */
export function parseLiveSources( raw: unknown ): LiveSource[] | null {
	if ( !Array.isArray( raw ) || raw.length > MAX_LIVE_SOURCES ) {
		return null;
	}
	const sources: LiveSource[] = [];
	for ( const entry of raw ) {
		const { id, label } = ( entry ?? {} ) as Record<string, unknown>;
		if ( !isLiveSourceId( id ) || !isLiveSourceLabel( label ) || sources.some( ( known ) => known.id === id ) ) {
			return null;
		}
		sources.push( { id, label } );
	}
	return sources;
}
