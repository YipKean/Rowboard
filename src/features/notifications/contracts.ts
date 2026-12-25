export type AppSource   = { packageName: string; appName: string };
function object( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}
// The dashboard's tolerant view of the receiver: only the identity and the page envelope are
// strict, so one malformed optional value cannot reject a whole page of good receipts.
export type ReceiptItem = Record<string, unknown> & { receiptId: string };
export type ReceiptPage = { items: ReceiptItem[]; nextCursor: string | null };
export function isReceiptItem( value: unknown ): value is ReceiptItem {
	return (
		object( value ) &&
		typeof value.receiptId === "string" &&
		value.receiptId.length > 0 &&
		value.receiptId.length <= 256
	);
}
export function isReceiptPage( value: unknown ): value is ReceiptPage {
	return (
		object( value ) &&
		Array.isArray( value.items ) &&
		value.items.length <= 100 &&
		value.items.every( isReceiptItem ) &&
		( value.nextCursor === null || typeof value.nextCursor === "string" )
	);
}
export function isAppPage( value: unknown ): value is { items: AppSource[] } {
	return (
		object( value ) &&
		Array.isArray( value.items ) &&
		value.items.length <= 1000 &&
		value.items.every(
			( item ) => object( item ) && typeof item.packageName === "string" && typeof item.appName === "string"
		)
	);
}
