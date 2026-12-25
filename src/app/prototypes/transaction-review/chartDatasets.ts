import { allTransactions, type PrototypeState } from "./model";
import { validFilterDate } from "./preFilters";
import { categoryFor } from "./reviewValues";
import type { ChartRecord } from "@/lib/charts/chartTypes";
import { TEMPERATURE_STATIONS } from "./chartSchemas";

const [ KUALA_LUMPUR, PETALING_JAYA, PUTRAJAYA ] = TEMPERATURE_STATIONS;

// Synthetic readings. The shape is the contract the calculation tests lean
// on: one Mon–Sun week (12–18 Oct) has no temperatures, the week after it
// (19–25 Oct) has no readings, and Sunday/Monday readings sit next to each
// other at each week and month boundary. Some humidity values are missing.
const TEMPERATURE_READINGS: [string, string, number | null, number | null][] = [
	[ "2026-09-25", KUALA_LUMPUR, 31.2, 68 ],
	[ "2026-09-26", PETALING_JAYA, 30.4, 71 ],
	[ "2026-09-27", PUTRAJAYA, 29.8, 74 ],
	[ "2026-09-28", KUALA_LUMPUR, 32.1, 66 ],
	[ "2026-09-29", PETALING_JAYA, 31.5, null ],
	[ "2026-09-30", PUTRAJAYA, 30.9, 70 ],
	[ "2026-10-01", KUALA_LUMPUR, 33, 63 ],
	[ "2026-10-01", PETALING_JAYA, 32.7, 66 ],
	[ "2026-10-02", PETALING_JAYA, 32.4, 65 ],
	[ "2026-10-03", PUTRAJAYA, 28.7, 79 ],
	[ "2026-10-04", KUALA_LUMPUR, 29.5, 76 ],
	[ "2026-10-05", PETALING_JAYA, 30.2, 72 ],
	[ "2026-10-06", PUTRAJAYA, 31.8, 67 ],
	[ "2026-10-07", KUALA_LUMPUR, 32.6, null ],
	[ "2026-10-08", PETALING_JAYA, 33.4, 62 ],
	[ "2026-10-09", PUTRAJAYA, 31.1, 69 ],
	[ "2026-10-10", KUALA_LUMPUR, 28.9, 81 ],
	[ "2026-10-11", PETALING_JAYA, 29.3, 77 ],
	[ "2026-10-12", KUALA_LUMPUR, null, 85 ],
	[ "2026-10-14", PUTRAJAYA, null, 83 ],
	[ "2026-10-16", PETALING_JAYA, null, null ],
	[ "2026-10-18", KUALA_LUMPUR, null, 88 ],
	[ "2026-10-26", PUTRAJAYA, 30.7, 73 ],
	[ "2026-10-27", KUALA_LUMPUR, 31.9, 68 ],
	[ "2026-10-28", PETALING_JAYA, 32.8, null ],
	[ "2026-10-29", PUTRAJAYA, 33.2, 64 ],
	[ "2026-10-29", KUALA_LUMPUR, 32.5, 66 ],
	[ "2026-10-30", KUALA_LUMPUR, 31.4, 70 ],
	[ "2026-10-31", PETALING_JAYA, 29.9, 75 ],
	[ "2026-11-01", PUTRAJAYA, 29.1, 78 ],
	[ "2026-11-02", KUALA_LUMPUR, 30.5, 72 ],
	[ "2026-11-03", PETALING_JAYA, 31, 69 ],
	[ "2026-11-04", PUTRAJAYA, 32.2, null ],
	[ "2026-11-05", KUALA_LUMPUR, 33.1, 63 ],
	[ "2026-11-05", PETALING_JAYA, 32.9, 65 ],
	[ "2026-11-06", PETALING_JAYA, 31.7, 67 ],
	[ "2026-11-07", PUTRAJAYA, 28.8, 80 ],
	[ "2026-11-08", KUALA_LUMPUR, 29.4, 77 ],
];

const TEMPERATURE_RECORDS: readonly ChartRecord[] = TEMPERATURE_READINGS.map(
	( [ recordedOn, station, temperature, humidity ], index ) => ( {
		id: `temp-${ String( index + 1 ).padStart( 3, "0" ) }`,
		values: { recordedOn, station, temperature, humidity },
	} )
);

// A saved date can pass the model's shape check yet not exist on the
// calendar; it reads as missing rather than landing in a wrong bucket.
function transactionRecords( state: PrototypeState ): ChartRecord[] {
	return allTransactions( state ).map( ( transaction ) => ( {
		id: transaction.id,
		values: {
			date: validFilterDate( transaction.date ) ? transaction.date : null,
			merchant: transaction.merchant,
			category: categoryFor( state, transaction ).category,
			amount: Number.isFinite( transaction.amount ) ? transaction.amount : null,
		},
	} ) );
}

// Every call returns the full dataset: table pages, selections and other
// charts never narrow it.
export function datasetRecords( state: PrototypeState, datasetId: string ): readonly ChartRecord[] {
	return datasetId === "temperature" ? TEMPERATURE_RECORDS : transactionRecords( state );
}
