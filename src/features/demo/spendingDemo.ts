import type { DatasetRecord } from "@/lib/datasets/contracts";
import { demoPayments } from "@/lib/demo/demoMessage";
import type { FormatDesk } from "@/lib/messageFormats/recentMessages";

const HOUR = 3_600_000;

// Every entry is made up. Each is so many hours old, newest first, so the past 30 days always have records.
// A shop's category comes from the lookup list in spendingWorkspace.ts.
const entries: [hoursAgo: number, merchant: string, direction: "In" | "Out", amount: number][] = [
	[ 2, "Kopi Corner", "Out", 8.5 ],
	[ 7, "Metro Line", "Out", 4.2 ],
	[ 26, "Green Basket Grocer", "Out", 86.4 ],
	[ 31, "Noodle House", "Out", 17.9 ],
	[ 52, "Acme Studio", "In", 4200 ],
	[ 57, "BrightNet Fibre", "Out", 129 ],
	[ 80, "Page and Pine Books", "Out", 45.9 ],
	[ 101, "City Power", "Out", 142.35 ],
	[ 126, "Kopi Corner", "Out", 12 ],
	[ 149, "Riverside Clinic", "Out", 75 ],
	[ 173, "Green Basket Grocer", "Out", 63.15 ],
	[ 197, "Metro Line", "Out", 4.2 ],
	[ 222, "Lantern Cinema", "Out", 36 ],
	[ 250, "Noodle House", "Out", 21.3 ],
	[ 298, "Corner Hardware", "Out", 58.7 ],
	[ 340, "Sam Lee", "In", 60 ],
	[ 366, "Green Basket Grocer", "Out", 92.8 ],
	[ 412, "Kopi Corner", "Out", 9.5 ],
	[ 459, "Pedal Works", "Out", 110 ],
	[ 505, "Sunrise Pharmacy", "Out", 32.6 ],
	[ 553, "Lantern Cinema", "Out", 24 ],
	[ 601, "Green Basket Grocer", "Out", 71.05 ],
	[ 650, "Noodle House", "Out", 19.8 ],
	[ 698, "City Water", "Out", 28.4 ],
	[ 772, "Acme Studio", "In", 4200 ],
	[ 777, "BrightNet Fibre", "Out", 129 ],
	[ 845, "Green Basket Grocer", "Out", 104.2 ],
	[ 940, "Page and Pine Books", "Out", 33 ],
	[ 1035, "Kopi Corner", "Out", 10.5 ],
	[ 1130, "City Power", "Out", 136.8 ],
];

export const spendingSchema = {
	label: "Spending (demo)",
	description: "Made-up payments that show summary cards, charts and tables.",
	recordId: "id",
	money: {
		amountFieldIds: [ "amount" ],
		direction: { fieldId: "direction", out: "Out", in: "In" },
		currencyFieldId: "currency",
	},
	fields: [
		{ id: "id", label: "Record ID", type: "text" as const },
		{
			id: "paidAt",
			label: "Date",
			type: "date" as const,
			format: "datetime" as const,
			defaultVisible: true,
		},
		{ id: "merchant", label: "Merchant", type: "text" as const, defaultVisible: true },
		{
			id: "amount",
			label: "Amount",
			type: "number" as const,
			format: "money" as const,
			defaultVisible: true,
		},
		{ id: "direction", label: "Direction", type: "text" as const, defaultVisible: true },
		{ id: "currency", label: "Currency", type: "text" as const },
	],
	capabilities: {
		filters: { merchant: [ "contains" as const ] },
		sorting: [],
		details: true,
		pagination: true,
		refresh: true,
	},
};

/**
 * The made-up payments, after any that the visitor's formats read from the demo's bank message. The same on
 * every read of one hour, so paging and record details agree.
 */
export function spendingRecords( desk?: FormatDesk ): DatasetRecord[] {
	const now  = Math.floor( Date.now() / HOUR ) * HOUR;
	const read = desk
		? demoPayments( desk ).map( ( { id, receivedAt, merchant, amount, direction, currency } ) => ( {
				id,
				paidAt: receivedAt,
				merchant,
				amount: Number( amount ),
				direction: direction === "credit" ? "In" : "Out",
				currency: currency ?? "MYR",
			} ) )
		: [];
	return [
		...read,
		...entries.map( ( [ hoursAgo, merchant, direction, amount ], index ) => ( {
			id: `spending-${ String( entries.length - index ).padStart( 3, "0" ) }`,
			paidAt: new Date( now - hoursAgo * HOUR ).toISOString(),
			merchant,
			amount,
			direction,
			currency: "MYR",
		} ) ),
	];
}
