import type { tourMessages } from "@/lib/i18n/tourMessages";

/** What the tour needs to know of the page, read again after every change. */
export type TourPage = {
	screen: "view" | "formats" | "other";
	dialog: "category" | "rule" | "chart" | "other" | null;
	/** The wording in the open format editor. */
	wording: string | null;
	/** The page says that the format was saved. */
	saved: boolean;
	/** A format already reads the message, for example when the tour is taken again. */
	alreadyRead: boolean;
	/** The payment from the message in the table. `reachable` is false while its fields are folded away. */
	payment: { category: string; chosen: boolean; reachable: boolean } | null;
	/** The opened chart's bars, and the one whose records show. */
	bars: readonly string[];
	bar: string | null;
};

export type TourStep = "format" | "lookup" | "chart";
export type StopId   = keyof typeof tourMessages.stops;

export type Stop = {
	id: StopId;
	/** The marked thing to press, or to look at when the stop has a button of its own. */
	mark: string;
	/** Set when the visitor only reads, and presses the tour's own button. */
	go?: "begin" | "next" | "done";
	values?: Record<string, string>;
};

/** The parts of the message that change, in the order the tour asks for them. */
export const MESSAGE_PARTS = [
	{ field: "amount", sample: "14.90" },
	{ field: "merchant", sample: "Kopi Corner" },
] as const;

export const OWN_CATEGORY = "Coffee";

/** Every step this page can show. Without a payment table with categories, the tour is the format alone. */
export function tourSteps( hasCategories: boolean, hasChart: boolean ): TourStep[] {
	return hasCategories ? [ "format", "lookup", ...( hasChart ? [ "chart" as const ] : [] ) ] : [ "format" ];
}

function _format( page: TourPage, last: boolean ): Stop | null {
	if ( page.screen !== "formats" ) {
		return null;
	}
	if ( page.saved ) {
		return { id: "saved", mark: "open-view" };
	}
	if ( page.wording === null ) {
		return page.alreadyRead ? { id: "alreadyRead", mark: "formats", go: last ? "done" : "next" } : null;
	}
	const next = MESSAGE_PARTS.find( ( { field } ) => !page.wording!.includes( `{${ field }}` ) );
	if ( !next ) {
		return { id: "fits", mark: "save-format" };
	}
	return page.wording.includes( next.sample )
		? { id: next.field, mark: `field-${ next.field }`, values: { sample: next.sample } }
		: null;
}

function _lookup( page: TourPage, last: boolean ): Stop | null {
	const category = page.payment?.category ?? "";
	if ( page.dialog === "category" ) {
		return { id: "create", mark: "create-category", values: { category: OWN_CATEGORY } };
	}
	if ( page.dialog === "rule" ) {
		return { id: "rule", mark: "save-rule", values: { category } };
	}
	if ( page.dialog || page.screen !== "view" || !page.payment ) {
		return null;
	}
	if ( page.payment.chosen ) {
		return { id: "moved", mark: "payment", go: last ? "done" : "next", values: { category } };
	}
	return page.payment.reachable
		? { id: "category", mark: "category", values: { category } }
		: { id: "fields", mark: "fields" };
}

function _chart( page: TourPage, seen: boolean ): Stop | null {
	const category = page.payment?.category ?? "";
	if ( page.dialog === "chart" ) {
		if ( page.bar !== null ) {
			return { id: "records", mark: "records", go: "done" };
		}
		return page.bars.includes( category )
			? { id: "bar", mark: "bar", values: { category } }
			: { id: "anyBar", mark: "bars" };
	}
	if ( page.dialog || page.screen !== "view" ) {
		return null;
	}
	return seen
		? { id: "end", mark: "chart", go: "done" }
		: { id: "expand", mark: "expand-chart", values: { category } };
}

/**
 * Where the tour stands, worked out from what is on screen, so that closing a dialog or going back never
 * strands it. Null while the page is still on its way there.
 */
export function tourStop( step: TourStep, page: TourPage, { last, seen }: { last: boolean; seen: boolean } ) {
	if ( step === "format" ) {
		return _format( page, last );
	}
	return step === "lookup" ? _lookup( page, last ) : _chart( page, seen );
}
