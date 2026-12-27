import "server-only";
import type { RulePack } from "./contract";

/** Touch 'n Go eWallet */
export const tng: RulePack = {
	name: "Touch 'n Go eWallet",
	currency: "MYR",
	symbol: "RM",
	rules: [
		{
			id: "paid",
			pattern: String.raw`^You have paid {amount} to {merchant}$`,
			direction: "debit",
			examples: [
				{ message: "You have paid RM1.00 to Ali Bin Abu", amount: "1.00", merchant: "Ali Bin Abu" },
				{
					message: "You have paid RM3.20 to ABC Sdn. Bhd.",
					amount: "3.20",
					merchant: "ABC Sdn. Bhd",
				},
			],
		},
		{
			id: "transfer_out",
			pattern: String.raw`^{amount} has been successfully transferred to {merchant}$`,
			direction: "debit",
			examples: [
				{
					message: "RM1.00 has been successfully transferred to Siti Aminah.",
					amount: "1.00",
					merchant: "Siti Aminah",
				},
			],
		},
		{
			id: "transfer_in",
			pattern: String.raw`^{merchant} has transferred {amount} to you\b`,
			direction: "credit",
			examples: [
				{
					message: "Tan Ah Kow has transferred RM1.00 to you. Tap here to check the details.",
					amount: "1.00",
					merchant: "Tan Ah Kow",
				},
			],
		},
		{
			id: "rfid_toll",
			pattern: String.raw`^{amount} was deducted via RFID for toll payment\b`,
			direction: "debit",
			merchant: "Toll (RFID)",
			examples: [
				{
					message: "RM1.00 was deducted via RFiD for toll payment on 28/11/2026",
					amount: "1.00",
					merchant: "Toll (RFID)",
				},
			],
		},
	],
};
