import "server-only";

/**
 * The wording one bank or wallet uses. To support another one, copy tng.ts, list the copy in
 * index.ts and run `npm test`, which checks every example against every pack.
 */
export type RulePack = {
	/** The name on the Message formats screen, such as "MAE by Maybank". */
	name: string;
	/** The three-letter code the amount is shown with, such as "MYR". */
	currency: string;
	/** How the messages write that currency, such as "RM". */
	symbol: string;
	rules: Rule[];
};

export type Rule = {
	/** Unique in its pack. Errors name the rule as "<pack>.<id>". */
	id: string;
	/**
	 * A regular expression for one line of the message, in any letter case. It must start with ^,
	 * because rules see the wording only and not which app sent it. Placeholders:
	 *
	 *   {amount}    the symbol and a number, such as RM1.00 or RM 1,234.50
	 *   {merchant}  the shop or person
	 *   {text}      any other text
	 *   {'}         a straight or curly apostrophe
	 *   {points}    a custom field that `fields` lists, under the name given there
	 */
	pattern: string;
	/** Money out, money in, or a known message with nothing to record. */
	direction: "debit" | "credit" | "none";
	/** The merchant to show when the message names none. */
	merchant?: string;
	/** Custom fields, and whether each is text or a number. Each becomes a column people can show. */
	fields?: Record<string, "text" | "number">;
	/** Real wording with made-up names and numbers, and what must be read from it. */
	examples: [Example, ...Example[]];
};

export type Example = {
	message: string;
	amount?: string;
	merchant?: string;
	fields?: Record<string, string | number>;
};
