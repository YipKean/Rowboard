import "server-only";
import type { RulePack } from "./contract";

const REFERENCE = String.raw`(?:\s*REF:\s*[A-Za-z0-9-]+)?`;

/** MAE by Maybank */
export const mae: RulePack = {
	name: "MAE by Maybank",
	currency: "MYR",
	symbol: "RM",
	rules: [
		{
			id: "transfer_out",
			pattern: String.raw`^You{'}ve transferred {amount} to {merchant}(?:{'}s {text})?\.?${ REFERENCE }\.?$`,
			direction: "debit",
			examples: [
				{
					message:
						"You've transferred RM 1.00 to RECIPIENT NAME's TOUCH N GO eWALLET account ending ****1111. REF: 123456789M",
					amount: "1.00",
					merchant: "RECIPIENT NAME",
				},
				{
					message: "You’ve transferred RM 25.00 to Some Body.",
					amount: "25.00",
					merchant: "Some Body",
				},
			],
		},
		{
			// The message does not say who sent the money.
			id: "transfer_in",
			pattern: String.raw`^You{'}ve just received {amount} in your {text}\.?${ REFERENCE }\.?$`,
			direction: "credit",
			examples: [
				{
					message:
						"You’ve just received RM 1.00 in your account ending ***2222. REF: 20261129TESTREF0001",
					amount: "1.00",
				},
			],
		},
	],
};
