import { DEMO_SOURCE_ID } from "@/lib/datasets/liveSources";
import { readMessage, type ActiveFormats } from "@/lib/messageFormats/apply";
import type { FormatDesk, RecentMessage, SeenApp } from "@/lib/messageFormats/recentMessages";

const MINUTE_MS = 60_000;

export const DEMO_MESSAGE_ID = "demo-bank-message";

export const DEMO_APP: SeenApp = { packageName: "demo.bank", appName: "Demo Bank" };

/** One made-up bank message, a minute old at `now`, for a visitor to write a format for. */
export function demoMessage( now = Date.now() ): RecentMessage {
	return {
		id: DEMO_MESSAGE_ID,
		sourceId: DEMO_SOURCE_ID,
		packageName: DEMO_APP.packageName,
		appName: DEMO_APP.appName,
		title: "Payment",
		text: "You paid RM14.90 at Kopi Corner.",
		bigText: null,
		receivedAt: new Date( now - MINUTE_MS ).toISOString(),
		rule: null,
	};
}

/** The payment the visitor's formats read from `message`, or null while none gives an amount. */
export function demoPayment( message: RecentMessage, active: ActiveFormats ) {
	const read                                              = readMessage( active, message, message.packageName );
	if ( !read || read.result.amount === null ) {
		return null;
	}
	const { amount, currency, direction, merchant, values } = read.result;
	return { id: message.id, receivedAt: message.receivedAt, amount, currency, direction, merchant, values };
}

/**
 * The payments a demo table adds to its made-up records: what the visitor's formats read from the demo
 * messages on `desk`. Empty outside a demo, because nothing puts a demo message there.
 */
export function demoPayments( desk: FormatDesk ) {
	return desk
		.recent()
		.messages.filter( ( message ) => message.sourceId === DEMO_SOURCE_ID )
		.flatMap( ( message ) => demoPayment( message, desk.active() ) ?? [] );
}
