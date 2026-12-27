import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { FIRST_SOURCE_ID } from "@/lib/datasets/liveSources";
import { jsonResponse, readJsonBody } from "../http";
import { builtInSources, type SourceTokens } from "../liveSources";
import { postgresDatabase } from "../postgresDatabase";
import { EXTRAS_KEY, type ItemExtras } from "@/lib/messageFormats/apply";
import { activeReader, type Wording } from "./classify";
import { isSensitive, parseIncoming } from "./incoming";
import {
	createNotificationStore,
	type Cursor,
	type NotificationStore,
	type StoredNotification,
} from "./store";

// The phone's webhook and the live table's source in one deployment, for hosts such as Vercel.
// WEBHOOK_BEARER_TOKEN turns it on for the first source, which otherwise reads RECEIVER_URL. More
// sources come from LIVE_SOURCES entries with tokens. Each sees only what its own phone sent.

const MAX_BODY_BYTES   = 1024 * 1024;
const UUID             = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
// Random tokens this long cannot be guessed, so the public address needs no attempt counter.
const MIN_TOKEN_LENGTH = 32;

type ReceiverSource         = SourceTokens & { id: string };
export type BuiltInReceiver = {
	sources: ReceiverSource[];
	/** False when a source may be missing because of a mistake in its entry. */
	complete: boolean;
	store: NotificationStore;
};
type Setup                  = BuiltInReceiver | "misconfigured" | null;

let connected: { url: string; store: NotificationStore } | null = null;

function _storeAt( url: string ) {
	if ( connected?.url !== url ) {
		connected = { url, store: createNotificationStore( postgresDatabase( url ).query ) };
	}
	return connected.store;
}

function _firstSource(): ReceiverSource | null {
	const uploadToken = process.env.WEBHOOK_BEARER_TOKEN?.trim() ?? "";
	const readToken   = process.env.DASHBOARD_BEARER_TOKEN?.trim() ?? "";
	return uploadToken ? { id: FIRST_SOURCE_ID, uploadToken, readToken } : null;
}

/** Null when the receiver is off, "misconfigured" when it is on but a setting is missing or unsafe. */
export function builtInReceiver(): Setup {
	const first      = _firstSource();
	const listed     = builtInSources();
	const sources    = first ? [ first, ...listed.sources ] : listed.sources;
	const url        = process.env.DATABASE_URL?.trim() ?? "";
	if ( !sources.length ) {
		// With an unreadable list, a phone that is told "not found" would drop its messages.
		return listed.complete ? null : "misconfigured";
	}
	// One token used twice would file a phone's messages under, or show them to, another source.
	const tokens     = sources.flatMap( ( { uploadToken, readToken } ) => [ uploadToken, readToken ] );
	const safeTokens =
		tokens.every( ( token ) => token.length >= MIN_TOKEN_LENGTH ) && new Set( tokens ).size === tokens.length;
	return safeTokens && url ? { sources, complete: listed.complete, store: _storeAt( url ) } : "misconfigured";
}

/** Whether a source is kept here, even when a setting has closed the receiver. No ID means the first source. */
export function isBuiltInSource( sourceId: string | null ) {
	return sourceId === null
		? _firstSource() !== null
		: builtInSources().sources.some( ( { id } ) => id === sourceId );
}

function _refuse( status: number, code: string, message: string ) {
	return jsonResponse( { ok: false, code, message }, status );
}

function _digest( value: string ) {
	return createHash( "sha256" ).update( value ).digest();
}

/** The source whose token was sent, or the refusal. Every source is compared, so timing tells nothing. */
function _sourceFor( header: string | null, sources: ReceiverSource[], kind: keyof SourceTokens ) {
	if ( !header?.startsWith( "Bearer " ) ) {
		return _refuse( 401, "unauthorized", "Unauthorized." );
	}
	const sent      = _digest( header.slice( 7 ).trim() );
	const [ found ] = sources.filter( ( source ) => timingSafeEqual( sent, _digest( source[ kind ] ) ) );
	return found ?? _refuse( 403, "forbidden", "Forbidden." );
}

function _unavailable() {
	return _refuse( 503, "receiver_unavailable", "Receiver unavailable." );
}

function _closed() {
	console.error(
		"The built-in receiver is closed. It needs DATABASE_URL, and tokens of 32 characters or more that are all different."
	);
	return _unavailable();
}

function _storageFailed( error: unknown ) {
	// The code only: a database message can quote the row it refused.
	console.error( "Notification storage failed.", ( error as { code?: unknown } ).code ?? "unknown" );
	return _unavailable();
}

/** The phone's source, or a refusal. An unknown token may belong to an entry that was left out: ask for a retry. */
function _uploadSource( request: Request, { sources, complete }: BuiltInReceiver ) {
	const source = _sourceFor( request.headers.get( "authorization" ), sources, "uploadToken" );
	return source instanceof Response && source.status === 403 && !complete ? _unavailable() : source;
}

/** Answers the phone. It keeps and resends a notification after 5xx, and gives up on it after 4xx. */
export async function receiveNotification( request: Request, receiver: Setup ) {
	if ( !receiver ) {
		return _refuse( 404, "not_found", "Not found." );
	}
	if ( receiver === "misconfigured" ) {
		return _closed();
	}
	const source = _uploadSource( request, receiver );
	if ( source instanceof Response ) {
		return source;
	}
	const parsed = await readJsonBody( request, MAX_BODY_BYTES, "Notification" );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	const item   = parseIncoming( parsed.body );
	if ( !item ) {
		return _refuse( 400, "invalid_payload", "Invalid notification payload." );
	}
	if ( isSensitive( item ) ) {
		return _refuse( 422, "sensitive_notification", "Sensitive notification rejected." );
	}
	try {
		const result = await receiver.store.save( source.id, item );
		return result.outcome === "conflict"
			? _refuse( 409, "event_id_conflict", "Event ID already exists with different content." )
			: jsonResponse( {
					ok: true,
					receiptId: result.receiptId,
					duplicate: result.outcome === "duplicate",
				} );
	} catch ( error ) {
		return _storageFailed( error );
	}
}

function _encodeCursor( { receivedAt, receiptId }: Cursor ) {
	return Buffer.from( JSON.stringify( [ receivedAt, receiptId ] ) ).toString( "base64url" );
}

function _decodeCursor( value: string ): Cursor | null {
	try {
		const [ receivedAt, receiptId ] = JSON.parse( Buffer.from( value, "base64url" ).toString() );
		return new Date( receivedAt ).toISOString() === receivedAt && UUID.test( receiptId )
			? { receivedAt, receiptId }
			: null;
	} catch {
		return null;
	}
}

/** The wording the item leaves out, for the formats people typed. They are applied in the browser. */
function _missingWording( { text }: { text: unknown }, wording: Wording ): ItemExtras {
	return {
		...( wording.text === text || String( text ).startsWith( wording.text ) ? {} : { text: wording.text } ),
		...( wording.bigText && wording.bigText !== wording.text ? { bigText: wording.bigText } : {} ),
	};
}

function _present( { item, wording }: StoredNotification ) {
	const reading            = activeReader()?.( wording );
	const extras: ItemExtras = {
		..._missingWording( item, wording ),
		...( reading?.rule ? { rule: reading.rule } : {} ),
		...( reading && Object.keys( reading.fields ).length ? { fields: reading.fields } : {} ),
	};
	return {
		...item,
		...( reading ? { processed: reading.processed } : {} ),
		...( Object.keys( extras ).length ? { [ EXTRAS_KEY ]: extras } : {} ),
	};
}

async function _readList( store: NotificationStore, sourceId: string, params: URLSearchParams ) {
	const before = params.get( "before" );
	const cursor = before ? _decodeCursor( before ) : null;
	if ( before && !cursor ) {
		return _refuse( 400, "invalid_query", "Invalid query." );
	}
	const page   = await store.list( sourceId, {
		limit: Number( params.get( "limit" ) || 50 ),
		before: cursor,
		packageName: params.get( "packageName" ) || null,
	} );
	return jsonResponse( {
		items: page.items.map( _present ),
		nextCursor: page.next && _encodeCursor( page.next ),
	} );
}

async function _readOne( store: NotificationStore, sourceId: string, receiptId: string ) {
	const stored = UUID.test( receiptId ) ? await store.get( sourceId, receiptId ) : null;
	return stored ? jsonResponse( _present( stored ) ) : _refuse( 404, "not_found", "Notification not found." );
}

/**
 * Answers the three read paths as an external receiver would. The caller has checked the query. The
 * token must be this source's own: another source's records would be saved under the wrong name.
 */
export async function readBuiltIn(
	sourceId: string | null,
	path: string,
	authorization: string,
	receiver: Setup
) {
	if ( !receiver || receiver === "misconfigured" ) {
		return _closed();
	}
	const { store }                  = receiver;
	const asked                      = receiver.sources.filter( ( { id } ) => id === ( sourceId ?? FIRST_SOURCE_ID ) );
	const source                     = _sourceFor( authorization, asked, "readToken" );
	if ( source instanceof Response ) {
		return source;
	}
	const { pathname, searchParams } = new URL( path, "http://receiver.invalid" );
	try {
		if ( pathname === "/api/notification-apps" ) {
			return jsonResponse( { items: await store.apps( source.id ) } );
		}
		return pathname === "/api/notifications"
			? await _readList( store, source.id, searchParams )
			: await _readOne( store, source.id, pathname.slice( "/api/notifications/".length ) );
	} catch ( error ) {
		return _storageFailed( error );
	}
}
