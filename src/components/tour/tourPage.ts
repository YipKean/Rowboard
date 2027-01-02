import { DEMO_MESSAGE_ID } from "@/lib/demo/demoMessage";
import type { Stop, TourPage } from "./tourPlan";

// Only this file knows how the tour finds things. Each has a data-tour mark, or the data attribute its
// component already had.

const PAYMENT = `[data-tour-record="${ DEMO_MESSAGE_ID }"]`;

// How a chart names the bar of one text value (see chartCalculations).
const BAR_KEY = "value:";

const MARKS: Record<string, string> = {
	formats: "#message-formats-title",
	payment: `${ PAYMENT }[data-tour="category"]`,
	category: `${ PAYMENT }[data-tour="category"]`,
	fields: `${ PAYMENT }[data-tour="fields"]`,
	"expand-chart": "[data-chart-expand]",
	chart: "[data-chart-graphic]",
	bars: "[data-chart-graphic]",
	records: "[data-chart-records]",
};

/** The dialog in front. It keeps the rest of the page from being pressed, the tour's own buttons too. */
export function frontDialog() {
	return (
		[ ...document.querySelectorAll<HTMLDialogElement>( "dialog[open]:not([data-closing])" ) ].at( -1 ) ?? null
	);
}

function _shown( element: Element ) {
	return element.getClientRects().length > 0 && !element.closest( "[inert]" );
}

function _findAll( selector: string, within: ParentNode = frontDialog() ?? document ) {
	return [ ...within.querySelectorAll<HTMLElement>( selector ) ].filter( _shown );
}

function _find( selector: string, within?: ParentNode ) {
	return _findAll( selector, within )[ 0 ] ?? null;
}

export function marked( { mark, values }: Stop ) {
	if ( mark === "bar" ) {
		return _find( `[data-chart-key="${ CSS.escape( BAR_KEY + ( values?.category ?? "" ) ) }"]` );
	}
	return _find( MARKS[ mark ] ?? `[data-tour="${ mark }"]` );
}

/**
 * Whether a press landed on what the stop asks for. On a phone the format screen shows each field twice,
 * under the message and in the list of fields, and either one will do.
 */
export function pressesMark( stop: Stop, target: Element ) {
	return (
		!!marked( stop )?.contains( target ) ||
		( stop.mark.startsWith( "field-" ) &&
			_findAll( `[data-tour="${ stop.mark }"]` ).some( ( field ) => field.contains( target ) ) )
	);
}

export const wordingBox = () => _find( '[data-tour="wording"]' ) as HTMLTextAreaElement | null;
export const demoChoice = () => _find( '[data-tour="message"]' );
export const addFormat  = () =>
	_find( '[data-format-opener="empty"]' ) ?? _find( '[data-format-opener^="group:"]' );

function _dialog(): TourPage["dialog"] {
	const front = frontDialog();
	if ( !front ) {
		return null;
	}
	if ( front.querySelector( '[data-tour="create-category"]' ) ) {
		return "category";
	}
	if ( front.querySelector( '[data-tour="save-rule"]' ) ) {
		return "rule";
	}
	return front.querySelector( "[data-chart-graphic]" ) ? "chart" : "other";
}

function _payment(): TourPage["payment"] {
	// Also behind a dialog, where it cannot be pressed.
	const cell = document.querySelector<HTMLElement>( MARKS.category );
	if ( !cell ) {
		return null;
	}
	return {
		category: cell.textContent?.trim() ?? "",
		chosen: cell.dataset.tourStatus === "manual" || cell.dataset.tourStatus === "confirmed",
		reachable: _find( MARKS.category, document ) !== null,
	};
}

export function readTourPage( screen: TourPage["screen"] ): TourPage {
	const front = frontDialog();
	return {
		screen,
		dialog: _dialog(),
		wording: wordingBox()?.value ?? null,
		saved: _find( '[data-tour="open-view"]' ) !== null,
		alreadyRead: _find( '[data-tour-read="true"]' ) !== null,
		payment: _payment(),
		bars: [ ...( front?.querySelectorAll<HTMLElement>( "[data-chart-key]" ) ?? [] ) ].map(
			( bar ) => bar.dataset.chartKey?.replace( BAR_KEY, "" ) ?? ""
		),
		bar: front?.querySelector( "[data-chart-records]" )
			? ( front.querySelector<HTMLElement>( "[data-chart-key][data-selected]" )?.dataset.chartKey ?? "" )
			: null,
	};
}
