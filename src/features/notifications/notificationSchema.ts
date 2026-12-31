import { discoveredFieldId } from "@/lib/datasets/fieldDiscovery";

// The twelve fields saved views, charts and review data already name. Discovery adds every
// other incoming path after these; it cannot supply the identity, the date formats, the
// computed Amount or the provider's capabilities.
export const notificationSchema = {
	label: "Notifications (live)",
	description: "Authenticated notification receipts from the configured source.",
	recordId: "receiptId",
	money: {
		amountFieldIds: [ "processedAmount", "amount" ],
		direction: { fieldId: "direction", out: "debit", in: "credit" },
		currencyFieldId: "currency",
	},
	fields: [
		{ id: "receivedAt", label: "Received", type: "date" as const, format: "datetime" as const },
		{ id: "appName", label: "App", type: "text" as const },
		{ id: "title", label: "Title", type: "text" as const },
		{ id: "amount", label: "Amount", type: "text" as const, defaultVisible: true },
		{ id: "text", label: "Message", type: "text" as const },
		{ id: "receiptId", label: "Receipt ID", type: "text" as const },
		{ id: "packageName", label: "Package", type: "text" as const },
		{ id: "postedAt", label: "Posted on phone", type: "date" as const, format: "epoch-ms" as const },
		// The source's classification as it arrives, for review rules and charts. Last, so
		// a new table's automatic columns stay the same.
		{ id: "processedAmount", label: "Amount (number)", type: "number" as const },
		{ id: "direction", label: "Direction", type: "text" as const },
		{ id: "merchant", label: "Merchant", type: "text" as const },
		{ id: "currency", label: "Currency", type: "text" as const },
	],
	capabilities: {
		filters: { packageName: [ "equals" as const ] },
		sorting: [],
		details: true,
		pagination: true,
		refresh: true,
	},
};

// Source paths the fields above already carry, so discovery skips them. Compared as encoded
// ids so a key containing "/" cannot pass for a nested path.
const legacyIds = new Set(
	[
		[ "receiptId" ],
		[ "receivedAt" ],
		[ "postedAt" ],
		[ "appName" ],
		[ "title" ],
		[ "text" ],
		[ "packageName" ],
		[ "processed", "amount" ],
		[ "processed", "direction" ],
		[ "processed", "merchant" ],
		[ "processed", "currency" ],
	].map( discoveredFieldId )
);

export function isLegacyPath( segments: string[] ) {
	return legacyIds.has( discoveredFieldId( segments ) );
}
