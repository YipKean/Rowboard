import { addFormat, demoChoice, wordingBox } from "./tourPage";
import { MESSAGE_PARTS, OWN_CATEGORY, type Stop, type TourPage, type TourStep } from "./tourPlan";

/** What the tour does for the visitor on the way to a stop: opens a new format with the bank message in it. */
export function arrangeWay( step: TourStep, page: TourPage ) {
	if ( step !== "format" || page.screen !== "formats" || page.saved ) {
		return;
	}
	if ( page.wording === null ) {
		addFormat()?.click();
	} else if ( page.wording === "" ) {
		demoChoice()?.click();
	}
}

/** What it does at a stop: marks the words to replace, or fills in a name that the visitor may change. */
export function arrangeStop( stop: Stop ) {
	const part = MESSAGE_PARTS.find( ( { field } ) => field === stop.id );
	if ( part ) {
		_selectWords( part.sample );
	}
	if ( stop.id === "create" ) {
		_offerCategory();
	}
}

function _selectWords( words: string ) {
	const box     = wordingBox();
	const at      = box?.value.indexOf( words ) ?? -1;
	if ( !box || at < 0 ) {
		return;
	}
	// The selection shows only with the focus, which on a phone would open the keyboard.
	box.inputMode = "none";
	box.focus( { preventScroll: true } );
	box.setSelectionRange( at, at + words.length );
}

function _offerCategory() {
	const dialog = document.querySelector( '[data-tour="create-category"]' )?.closest( "dialog" );
	const input  = dialog?.querySelector<HTMLInputElement>( "input[data-modal-focus]" );
	if ( !dialog || !input || input.value ) {
		return;
	}
	// React only notices a value that changed through the element's own setter.
	Object.getOwnPropertyDescriptor( HTMLInputElement.prototype, "value" )?.set?.call( input, OWN_CATEGORY );
	input.dispatchEvent( new Event( "input", { bubbles: true } ) );
	const rule   = dialog.querySelector<HTMLInputElement>( 'input[data-tour="with-rule"]' );
	if ( rule && !rule.checked && !rule.disabled ) {
		rule.click();
	}
}
