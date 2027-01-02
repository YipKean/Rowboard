// Made-up names, messages and amounts for the welcome page. Nothing here comes from anyone's records.

export type Payment = { merchant: string; amount: number; category: string; date: string };

export const SAMPLE_PAYMENTS: readonly Payment[] = [
	{ merchant: "Noodle House", amount: 18.9, category: "Food", date: "12 Jan" },
	{ merchant: "Grocer Lane", amount: 41.8, category: "Groceries", date: "11 Jan" },
	{ merchant: "Metro Transit", amount: 4.2, category: "Transport", date: "11 Jan" },
	{ merchant: "Kedai Kopi Ah Seng", amount: 9.4, category: "Food", date: "10 Jan" },
	{ merchant: "Corner Pharmacy", amount: 27.8, category: "Health", date: "9 Jan" },
	{ merchant: "Kedai Kopi Ah Seng", amount: 12, category: "Food", date: "8 Jan" },
	{ merchant: "Noodle House", amount: 14.9, category: "Food", date: "7 Jan" },
	{ merchant: "Grocer Lane", amount: 62.3, category: "Groceries", date: "6 Jan" },
	{ merchant: "Metro Transit", amount: 4.2, category: "Transport", date: "6 Jan" },
	{ merchant: "Kedai Kopi Ah Seng", amount: 8.5, category: "Food", date: "5 Jan" },
];

/** The date of a payment that a visitor adds: the day after the newest sample. */
export const ADDED_DATE = "13 Jan";

export const EXAMPLES = [
	{
		id: "payment",
		format: "Paid RM{amount} at {merchant}. You earned {points} points",
		message: "Paid RM18.90 at Noodle House. You earned 19 points",
	},
	{
		id: "bill",
		format: "Your bill of RM{amount} from {merchant} is ready",
		message: "Your bill of RM38.60 from City Water is ready",
	},
	{
		id: "parcel",
		format: "Your parcel from {shop} arrives on {day}",
		message: "Your parcel from Grocer Lane arrives on Friday",
	},
] as const;

/** Each name with the keyword that gives its category, in the order the page lists them. */
export const LOOKUPS = [
	{ before: "Kedai ", keyword: "Kopi", after: " Ah Seng", category: "Food" },
	{ before: "Metro ", keyword: "Transit", after: "", category: "Transport" },
	{ before: "", keyword: "Grocer", after: " Lane", category: "Groceries" },
	{ before: "Corner ", keyword: "Pharmacy", after: "", category: "Health" },
] as const;

const KEYWORDS: readonly [category: string, keywords: readonly string[]][] = [
	[ "Food", [ "kopi", "noodle", "cafe", "restaurant" ] ],
	[ "Groceries", [ "grocer", "mart" ] ],
	[ "Transport", [ "transit", "toll", "taxi" ] ],
	[ "Health", [ "pharmacy", "clinic" ] ],
	[ "Utilities", [ "water", "electric" ] ],
];

/** The category a keyword suggests for a name, or null. */
export function suggestedCategory( merchant: string ) {
	const name = merchant.toLowerCase();
	return KEYWORDS.find( ( [ , words ] ) => words.some( ( word ) => name.includes( word ) ) )?.[ 0 ] ?? null;
}

const money = new Intl.NumberFormat( "en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 } );

export function formatAmount( amount: number ) {
	return money.format( amount );
}
