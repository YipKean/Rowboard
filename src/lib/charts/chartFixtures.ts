import type { ChartDataset, ChartRecord, IndividualChartConfig, SummaryChartConfig } from "./chartTypes";

// Small inline datasets for the chart tests. They mirror the shape a host
// builds from its own schema without importing any host.

export const FIXTURE_CATEGORIES = [ "Food", "Petrol", "Parking", "Entertainment" ];

export const TRANSACTIONS_DATASET: ChartDataset = {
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
		{ id: "category", label: "Category", type: "lookup", options: FIXTURE_CATEGORIES },
		{ id: "amount", label: "Amount", type: "number" },
	],
};

export const TEMPERATURE_DATASET: ChartDataset = {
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
		{
			id: "station",
			label: "Station",
			type: "lookup",
			options: [ "Kuala Lumpur", "Petaling Jaya", "Putrajaya" ],
		},
		{ id: "temperature", label: "Temperature (°C)", type: "number" },
		{ id: "humidity", label: "Humidity (%)", type: "number" },
	],
};

export function fixtureDataset( datasetId: string ) {
	return [ TRANSACTIONS_DATASET, TEMPERATURE_DATASET ].find( ( dataset ) => dataset.id === datasetId );
}

export function record( id: string, values: ChartRecord["values"] ): ChartRecord {
	return { id, values };
}

export function summaryConfig( overrides: Partial<SummaryChartConfig> = {} ): SummaryChartConfig {
	return {
		datasetId: "transactions",
		mode: "summary",
		group: { fieldId: "category" },
		measure: { calc: "count" },
		groupAxis: "x",
		filters: [],
		...overrides,
	};
}

export function individualConfig( overrides: Partial<IndividualChartConfig> = {} ): IndividualChartConfig {
	return {
		datasetId: "transactions",
		mode: "individual",
		xFieldId: "category",
		yFieldId: "amount",
		filters: [],
		...overrides,
	};
}
