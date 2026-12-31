import type {
	DatasetFilter,
	DatasetPage,
	DatasetRecord,
	DatasetSession,
	SourceCredential,
	SourceProvider,
} from "@/lib/datasets/contracts";
import { checkDatasetRequest, DatasetReadError } from "@/lib/datasets/contracts";
import { discoveredFieldId, flattenLeaves } from "@/lib/datasets/fieldDiscovery";
import { FIRST_SOURCE_ID } from "@/lib/datasets/liveSources";
import { applyFormats, EXTRAS_KEY, itemText, type ItemExtras } from "@/lib/messageFormats/apply";
import { createFormatDesk, type FormatDesk, type RecentMessage } from "@/lib/messageFormats/recentMessages";
import {
	isAppPage,
	isReceiptItem,
	isReceiptPage,
	type AppSource,
	type ReceiptItem,
	type ReceiptPage,
} from "./contracts";
import { isLegacyPath, notificationSchema } from "./notificationSchema";
import { notificationRead, ReadError } from "./notificationsClient";

function _object( value: unknown ): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray( value )
		? ( value as Record<string, unknown> )
		: {};
}

function _isText( value: unknown ): value is string {
	return typeof value === "string";
}

function _isDecimal( value: unknown ): value is string {
	return typeof value === "string" && /^\d{1,15}(?:\.\d{1,4})?$/.test( value );
}

function _isCurrency( value: unknown ): value is string {
	return typeof value === "string" && /^[A-Z]{3}$/.test( value );
}

function _isDirection( value: unknown ): value is "debit" | "credit" {
	return value === "debit" || value === "credit";
}

function _isInstant( value: unknown ): value is string {
	return typeof value === "string" && value.length > 0;
}

function _isEpochMs( value: unknown ): value is number {
	return Number.isSafeInteger( value );
}

function displayAmount( processed: Record<string, unknown>, amount: string | null, currency: string | null ) {
	if ( processed.state === "pending" || processed.state === "processing" ) {
		return "Pending";
	}
	if ( processed.state !== "completed" || processed.kind !== "transaction" || !amount || !currency ) {
		return null;
	}
	return currency + " " + amount;
}

// Reads one legacy field. A present value of the wrong shape becomes null and its raw
// value is kept in the "Other source values" bucket, so the row survives.
function _legacyValue<T>(
	raw: unknown,
	path: string[],
	valid: ( value: unknown ) => value is T,
	leftover: [string, unknown][]
): T | null {
	if ( valid( raw ) ) {
		return raw;
	}
	if ( raw !== null && raw !== undefined ) {
		leftover.push( [ discoveredFieldId( path ), raw ] );
	}
	return null;
}

function toRecord( raw: ReceiptItem ): DatasetRecord {
	const leftover: [string, unknown][] = [];
	const processed                     = _object( raw.processed );
	const amount                        = _legacyValue( processed.amount, [ "processed", "amount" ], _isDecimal, leftover );
	const currency                      = _legacyValue( processed.currency, [ "processed", "currency" ], _isCurrency, leftover );
	const record: DatasetRecord         = {
		receiptId: raw.receiptId,
		receivedAt: _legacyValue( raw.receivedAt, [ "receivedAt" ], _isInstant, leftover ),
		appName: _legacyValue( raw.appName, [ "appName" ], _isText, leftover ),
		title: _legacyValue( raw.title, [ "title" ], _isText, leftover ),
		amount: displayAmount( processed, amount, currency ),
		text: _legacyValue( raw.text, [ "text" ], _isText, leftover ),
		packageName: _legacyValue( raw.packageName, [ "packageName" ], _isText, leftover ),
		postedAt: _legacyValue( raw.postedAt, [ "postedAt" ], _isEpochMs, leftover ),
		processedAmount: amount === null ? null : Number( amount ),
		direction: _legacyValue( processed.direction, [ "processed", "direction" ], _isDirection, leftover ),
		merchant: _legacyValue( processed.merchant, [ "processed", "merchant" ], _isText, leftover ),
		currency,
		...flattenLeaves( raw, isLegacyPath ),
	};
	if ( leftover.length > 0 ) {
		record[ "@" ] = Object.fromEntries( leftover );
	}
	return record;
}

function filterValue( filters: DatasetFilter[], fieldId: string ) {
	return filters.find( ( filter ) => filter.fieldId === fieldId && filter.operator === "equals" )?.value;
}

function _recent( sourceId: string, item: ReceiptItem ): RecentMessage {
	const text = ( value: unknown ) => ( typeof value === "string" ? value : "" );
	return {
		...itemText( item ),
		id: item.receiptId,
		sourceId,
		packageName: text( item.packageName ) || null,
		appName: text( item.appName ),
		receivedAt: text( item.receivedAt ),
		rule: text( ( _object( item[ EXTRAS_KEY ] ) as ItemExtras ).rule ) || null,
	};
}

function page(
	value: ReceiptPage,
	apps: AppSource[],
	read: ( item: ReceiptItem ) => DatasetRecord
): DatasetPage {
	return {
		records: value.items.map( read ),
		nextCursor: value.nextCursor,
		options: {
			packageName: apps.map( ( app ) => ( {
				value: app.packageName,
				label:
					apps.filter( ( other ) => other.appName === app.appName ).length > 1
						? `${ app.appName || app.packageName } (${ app.packageName })`
						: app.appName || app.packageName,
			} ) ),
		},
		fetchedAt: new Date().toISOString(),
	};
}

function sourceError( failure: unknown, signal: AbortSignal ): never {
	if ( signal.aborted ) {
		throw failure;
	}
	if ( failure instanceof ReadError && failure.noToken ) {
		throw new DatasetReadError( "authentication-required", "Connect this source to load records." );
	}
	if ( failure instanceof ReadError ) {
		const code =
			failure.status === 401 || failure.status === 403
				? "authentication-rejected"
				: failure.status === 404
					? "missing-record"
					: failure.invalidResponse
						? "invalid-response"
						: "unavailable";
		throw new DatasetReadError( code, failure.message );
	}
	throw new DatasetReadError( "unavailable", "Cannot load notifications. Check the receiver and retry." );
}

// The source and the token come from the same connection, so a token only goes to its own source.
function session( sourceId: string, credential: SourceCredential, desk: FormatDesk ): DatasetSession {
	let cachedApps: { items: AppSource[] } | undefined;
	const read    = ( item: ReceiptItem ) => toRecord( applyFormats( item, desk.active() ) as ReceiptItem );
	const missing = typeof credential === "string" && !credential.trim();
	const url     = ( path: string, params = new URLSearchParams() ) => {
		if ( sourceId !== FIRST_SOURCE_ID ) {
			params.set( "source", sourceId );
		}
		return params.size > 0 ? `${ path }?${ params }` : path;
	};
	return {
		async read( request, parentSignal ) {
			parentSignal.throwIfAborted();
			if ( missing ) {
				throw new DatasetReadError( "authentication-required", "Connect this source to load records." );
			}
			checkDatasetRequest( request, notificationSchema.capabilities );
			if ( !request.cursor ) {
				cachedApps = undefined;
			}
			const sibling = new AbortController();
			const signal  = AbortSignal.any( [ parentSignal, sibling.signal ] );
			try {
				const params          = new URLSearchParams( { limit: String( request.limit ) } );
				const packageName     = filterValue( request.filters, "packageName" );
				if ( packageName ) {
					params.set( "packageName", packageName );
				}
				if ( request.cursor ) {
					params.set( "before", request.cursor );
				}
				const [ value, apps ] = await Promise.all( [
					notificationRead<ReceiptPage>(
						url( "/api/notifications", params ),
						credential,
						signal,
						isReceiptPage
					),
					cachedApps ??
						notificationRead<{ items: AppSource[] }>(
							url( "/api/notification-apps" ),
							credential,
							signal,
							isAppPage
						),
				] );
				signal.throwIfAborted();
				cachedApps            = apps;
				desk.add(
					value.items.map( ( item ) => _recent( sourceId, item ) ),
					apps.items
				);
				return page( value, apps.items, read );
			} catch ( failure ) {
				return sourceError( failure, parentSignal );
			} finally {
				sibling.abort();
			}
		},
		async readDetail( recordId, signal ) {
			signal.throwIfAborted();
			if ( missing ) {
				throw new DatasetReadError( "authentication-required", "Connect this source to load records." );
			}
			try {
				return read(
					await notificationRead<ReceiptItem>(
						url( `/api/notifications/${ encodeURIComponent( recordId ) }` ),
						credential,
						signal,
						isReceiptItem
					)
				);
			} catch ( failure ) {
				return sourceError( failure, signal );
			}
		},
	};
}

/** Live notifications, read with the formats on `desk`. */
export function createNotificationProvider( desk: FormatDesk = createFormatDesk() ) {
	return {
		authentication: "read-token",
		datasets: {
			receipts: {
				definition: notificationSchema,
				discoversFields: true,
				createSession: ( { sourceId, credential } ) => session( sourceId, credential, desk ),
			},
		},
	} satisfies SourceProvider;
}
