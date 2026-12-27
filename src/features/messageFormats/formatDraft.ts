import { formatResult, messageLines, type FormatResult, type MessageText } from "@/lib/messageFormats/apply";
import { newFields, type MessageFormat } from "@/lib/messageFormats/document";
import { compileWording, explainMismatch, matchLine, type Mismatch } from "@/lib/messageFormats/match";
import type { RecentMessage } from "@/lib/messageFormats/recentMessages";
import {
	CURRENCIES,
	isBuiltInField,
	MAX_WORDING,
	typedCurrency,
	wordingFields,
	wordingProblem,
	type CustomFields,
	type FieldKind,
} from "@/lib/messageFormats/wording";

/** A format being written. Empty text stands for "not set" until it is saved. */
export type FormatDraft = {
	id: string;
	isNew: boolean;
	original?: { format: MessageFormat; groupId: string };
	groupId: string;
	wording: string;
	packageName: string;
	direction: "debit" | "credit";
	currency: string;
	merchant: string;
	/** Chosen for the fields this wording introduces. */
	types: Record<string, FieldKind>;
	/** Custom fields to leave out of the open view's tables. */
	hidden: string[];
	test: string;
};

export function newDraft( id: string, groupId: string, changes: Partial<FormatDraft> = {} ): FormatDraft {
	return {
		id,
		isNew: true,
		groupId,
		wording: "",
		packageName: "",
		direction: "debit",
		currency: CURRENCIES[ 0 ],
		merchant: "",
		types: {},
		hidden: [],
		test: "",
		...changes,
	};
}

export function customFieldsOf( wording: string ) {
	return wordingFields( wording ).filter( ( key ) => !isBuiltInField( key ) );
}

export function draftOf( format: MessageFormat, groupId: string, test: string ): FormatDraft {
	return newDraft( format.id, groupId, {
		isNew: false,
		original: { format, groupId },
		wording: format.wording,
		packageName: format.from.packageName ?? "",
		direction: format.direction ?? "debit",
		currency: format.currency ?? CURRENCIES[ 0 ],
		merchant: format.merchant ?? "",
		// Its columns were chosen before, so an edit shows only what it adds.
		hidden: customFieldsOf( format.wording ),
		test,
	} );
}

export function draftFormat( draft: FormatDraft ): MessageFormat {
	const wording   = draft.wording.trim();
	const fields    = wordingFields( wording );
	const hasAmount = fields.includes( "amount" );
	return {
		id: draft.id,
		wording,
		from: {
			sourceId: draft.original?.format.from.sourceId ?? null,
			packageName: draft.packageName || null,
		},
		direction: hasAmount ? draft.direction : null,
		currency: hasAmount && !typedCurrency( wording ) ? draft.currency : null,
		merchant: fields.includes( "merchant" ) ? null : draft.merchant.trim() || null,
	};
}

/** The fields the draft adds and their types: as chosen, or as the column already is. */
export function draftTypes(
	draft: FormatDraft,
	fields: CustomFields,
	knownTypes: Readonly<Record<string, FieldKind>>
): Record<string, FieldKind> {
	return Object.fromEntries(
		newFields( draft.wording, fields ).map( ( key ) => [
			key,
			( Object.hasOwn( knownTypes, key ) && knownTypes[ key ] ) ||
				( Object.hasOwn( draft.types, key ) ? draft.types[ key ] : guessKind( draft, key ) ),
		] )
	);
}

/** Explicit choices remain pending if another device establishes a different type. */
export function draftTypeConflicts(
	draft: FormatDraft,
	fields: CustomFields,
	knownTypes: Readonly<Record<string, FieldKind>>
) {
	return customFieldsOf( draft.wording ).flatMap( ( key ) => {
		if ( !Object.hasOwn( draft.types, key ) ) {
			return [];
		}
		const stored = Object.hasOwn( fields, key )
			? fields[ key ].type
			: Object.hasOwn( knownTypes, key )
				? knownTypes[ key ]
				: null;
		const chosen = draft.types[ key ];
		return stored && stored !== chosen ? [ { key, chosen, stored } ] : [];
	} );
}

/** Number when the test message has a plain number there, such as "19 points". */
export function guessKind( { wording, test, currency }: FormatDraft, key: string ): FieldKind {
	if ( wordingProblem( wording ) ) {
		return "text";
	}
	const compiled = compileWording(
		wording,
		{ [ key ]: { type: "number" } },
		typedCurrency( wording ) ? null : currency
	);
	return test.split( /\r?\n/ ).some( ( line ) => matchLine( compiled, line ) ) ? "number" : "text";
}

export type Trial = { fits: true; result: FormatResult } | { fits: false; mismatch: Mismatch | null };

/** What the draft makes of the test message, read exactly as the table would read it. */
export function tryDraft( draft: FormatDraft, fields: CustomFields ): Trial | null {
	if ( !draft.test.trim() || wordingProblem( draft.wording ) ) {
		return null;
	}
	const compiled = compileWording( draft.wording, fields, draftFormat( draft ).currency );
	const lines    = messageLines( { title: "", text: draft.test, bigText: null } ).filter( ( line ) => line.trim() );
	for ( const line of lines ) {
		const matched = matchLine( compiled, line );
		if ( matched ) {
			return { fits: true, result: formatResult( draftFormat( draft ), matched ) };
		}
	}
	return { fits: false, mismatch: explainMismatch( compiled, lines[ 0 ] ) };
}

/** The line of a message a person would start a format from. */
export function startingLine( message: MessageText ) {
	const line = messageLines( message ).find( ( part ) => part.trim() ) ?? "";
	return line.replace( /[{}]/g, "" ).trim().slice( 0, MAX_WORDING );
}

const MAX_SUGGESTIONS = 3;

/** Different messages that nothing reads yet, newest first. */
export function suggestions( messages: readonly RecentMessage[], isRead: ( message: RecentMessage ) => boolean ) {
	const lines = new Map<string, RecentMessage>();
	for ( const message of messages ) {
		const line = startingLine( message );
		if ( line && !lines.has( line ) && !isRead( message ) ) {
			lines.set( line, message );
		}
		if ( lines.size === MAX_SUGGESTIONS ) {
			break;
		}
	}
	return [ ...lines ].map( ( [ line, message ] ) => ( { line, message } ) );
}
