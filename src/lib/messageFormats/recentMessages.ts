import { NO_FORMATS, type ActiveFormats, type MessageText } from "./apply";

/** A notification as it arrived, for trying a format on. */
export type RecentMessage = MessageText & {
	id: string;
	sourceId: string;
	packageName: string | null;
	appName: string;
	receivedAt: string;
	/** The built-in rule that read it, as "<set>.<rule>", also while its set is switched off. */
	rule: string | null;
};

export type SeenApp        = { packageName: string; appName: string };
export type RecentMessages = { messages: readonly RecentMessage[]; apps: readonly SeenApp[] };

const NOTHING: RecentMessages = { messages: [], apps: [] };
const MAX_MESSAGES            = 100;

/**
 * What the live sources and the Message formats screen share while the page is open: the formats to read
 * with, and the messages that arrived last. The messages stay in memory and are never stored from here.
 */
export function createFormatDesk() {
	let active    = NO_FORMATS;
	let recent    = NOTHING;
	const waiting = new Set<() => void>();

	return {
		active: () => active,
		use( formats: ActiveFormats ) {
			active = formats;
		},
		recent: () => recent,
		subscribe( listener: () => void ) {
			waiting.add( listener );
			return () => void waiting.delete( listener );
		},
		/** Adds a page a source returned. A message that arrives again replaces its earlier copy. */
		add( messages: RecentMessage[], apps: SeenApp[] ) {
			const kept = new Map( [ ...recent.messages, ...messages ].map( ( message ) => [ message.id, message ] ) );
			const seen = new Map( [ ...recent.apps, ...apps ].map( ( app ) => [ app.packageName, app ] ) );
			recent     = {
				messages: [ ...kept.values() ]
					.sort( ( a, b ) => b.receivedAt.localeCompare( a.receivedAt ) )
					.slice( 0, MAX_MESSAGES ),
				apps: [ ...seen.values() ].sort( ( a, b ) => a.appName.localeCompare( b.appName ) ),
			};
			waiting.forEach( ( listener ) => listener() );
		},
	};
}

export type FormatDesk = ReturnType<typeof createFormatDesk>;
