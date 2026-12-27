import "server-only";
import type { RulePack } from "./contract";

// Spelled out, so a shop called "Kedai on Wheels" is not cut at " on ".
const DATE = String.raw`\d{1,2}/\d{1,2}/\d{4},\s*\d{1,2}:\d{2}\s*[AP]M\s*\(GMT[+-]\d{1,2}\)`;

/** Ryt Bank */
export const ryt: RulePack = {
	name: "Ryt Bank",
	currency: "MYR",
	symbol: "RM",
	rules: [
		{
			id: "transfer_out",
			pattern: String.raw`^You{'}ve sent {amount} to {merchant}(?: on ${ DATE })?(?: using your {text})?\.?$`,
			direction: "debit",
			examples: [
				{
					message:
						"You've sent RM0.01 to RECIPIENT NAME on 29/11/2026, 3:30 AM (GMT+8) using your Main Account.",
					amount: "0.01",
					merchant: "RECIPIENT NAME",
				},
				{
					message: "You’ve sent RM1,000.00 to Kedai on Wheels using your Main Account.",
					amount: "1000.00",
					merchant: "Kedai on Wheels",
				},
			],
		},
		{
			id: "card_payment",
			pattern: String.raw`^{amount} paid at {merchant}(?: using your {text})?\.?$`,
			direction: "debit",
			examples: [
				{
					message: "RM20.50 paid at Test Burger 1010209 using your Main Account.",
					amount: "20.50",
					merchant: "Test Burger 1010209",
				},
			],
		},
		{
			id: "daily_interest",
			pattern: String.raw`^Ka-ching! Your daily interest is in!?$`,
			direction: "none",
			examples: [ { message: "Ka-ching! Your daily interest is in!" } ],
		},
	],
};
