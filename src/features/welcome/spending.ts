import type { Payment } from "./samples";

export type MerchantTotal = { merchant: string; total: number };

/** What a chart of these payments shows. Merchants keep the order they first appear in. */
export function spending( samples: readonly Payment[], added: readonly Payment[] ) {
	const totals   = new Map<string, number>();
	// Samples first and then the visitor's own, oldest first, so a new bar always joins at the end.
	for ( const { merchant, amount } of [ ...samples, ...added.toReversed() ] ) {
		totals.set( merchant, ( totals.get( merchant ) ?? 0 ) + amount );
	}
	const payments = [ ...added, ...samples ];
	const total    = payments.reduce( ( sum, payment ) => sum + payment.amount, 0 );
	return {
		payments,
		total,
		average: total / payments.length,
		merchants: [ ...totals ].map( ( [ merchant, sum ] ): MerchantTotal => ( { merchant, total: sum } ) ),
	};
}
