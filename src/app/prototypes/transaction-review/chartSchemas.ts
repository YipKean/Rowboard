import type { ChartDataset } from "@/lib/charts/chartTypes";

// The prototype's two fixed dataset schemas. This module stays model-free so
// restoring a saved view never has to import the transaction model; records
// live in chartDatasets.ts.

export const PROTOTYPE_CHART_DATASET_IDS = [ "transactions", "temperature" ] as const;

export const TEMPERATURE_STATIONS = [ "Kuala Lumpur", "Petaling Jaya", "Putrajaya" ] as const;

// Fixed schemas keep saved field ids stable. Custom annotation fields are
// deliberately left out of the transactions dataset. Category and Station
// filter as lookups, so their options are resolved here.
export function prototypeChartDatasets( categories: readonly string[] ): ChartDataset[] {
	return [
		{
			id: "transactions",
			label: "Transactions",
			fields: [
				{ id: "date", label: "Date created", type: "date" },
				{ id: "merchant", label: "Merchant", type: "text" },
				{ id: "category", label: "Category", type: "text" },
				{ id: "amount", label: "Amount", type: "number", prefix: "RM" },
			],
			filterFields: [
				{ id: "date", label: "Date created", type: "date" },
				{ id: "merchant", label: "Merchant", type: "text" },
				{ id: "category", label: "Category", type: "lookup", options: [ ...categories ] },
				{ id: "amount", label: "Amount", type: "number" },
			],
		},
		{
			id: "temperature",
			label: "Temperature readings",
			fields: [
				{ id: "recordedOn", label: "Reading date", type: "date" },
				{ id: "station", label: "Station", type: "text" },
				{ id: "temperature", label: "Temperature (°C)", type: "number" },
				{ id: "humidity", label: "Humidity (%)", type: "number" },
			],
			filterFields: [
				{ id: "recordedOn", label: "Reading date", type: "date" },
				{ id: "station", label: "Station", type: "lookup", options: [ ...TEMPERATURE_STATIONS ] },
				{ id: "temperature", label: "Temperature (°C)", type: "number" },
				{ id: "humidity", label: "Humidity (%)", type: "number" },
			],
		},
	];
}

export function prototypeChartDataset(
	datasetId: string,
	categories: readonly string[]
): ChartDataset | undefined {
	return prototypeChartDatasets( categories ).find( ( dataset ) => dataset.id === datasetId );
}
