import { defaultDashboardConfig, defaultTableForDataset, tableItem } from "@/lib/dashboard/contracts";
import type { DashboardConfig, DashboardViewItem } from "@/lib/dashboard/contracts";
import type { PreFilterCondition } from "@/lib/dashboard/preFilters";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { optionIdFor, type ReviewField, type ReviewState } from "@/lib/review/state";
import type { LookupDefinition } from "@/lib/review/types";

/** The made-up spending records. Only the sources of a demo list them, so their presence marks a demo. */
export const DEMO_SPENDING_DATASET_ID = "demo-spending";
export const DEMO_CATEGORY_FIELD_ID   = "review-demo-category";
export const DEMO_CATEGORY_LIST_ID    = "lookup-demo-category";

const LIST_NAMES = [ "Category", "Category (demo)" ];

// Each category with the shops whose payments it takes.
const SHOPS: Record<string, string[]> = {
	Food: [ "Kopi Corner", "Noodle House" ],
	Groceries: [ "Green Basket Grocer" ],
	Transport: [ "Metro Line", "Pedal Works" ],
	Bills: [ "BrightNet Fibre", "City Power", "City Water" ],
	Shopping: [ "Page and Pine Books", "Corner Hardware" ],
	Health: [ "Riverside Clinic", "Sunrise Pharmacy" ],
	Leisure: [ "Lantern Cinema" ],
	Salary: [ "Acme Studio" ],
	Transfer: [ "Sam Lee" ],
};

function _list( name: string ): LookupDefinition {
	return {
		id: DEMO_CATEGORY_LIST_ID,
		name,
		values: Object.keys( SHOPS ),
		rules: Object.entries( SHOPS ).map( ( [ category, keywords ] ) => {
			const optionId = optionIdFor( DEMO_CATEGORY_LIST_ID, category );
			return { id: `rule-${ optionId }`, optionId, keywords, match: "contains" };
		} ),
	};
}

const categoryField: ReviewField = {
	id: DEMO_CATEGORY_FIELD_ID,
	datasetId: DEMO_SPENDING_DATASET_ID,
	label: "Category",
	type: "lookup",
	lookupId: DEMO_CATEGORY_LIST_ID,
	settings: {
		lookupId: DEMO_CATEGORY_LIST_ID,
		enabled: true,
		sourceFieldIds: [ "merchant" ],
		rules: [],
		rulesFrom: "list",
	},
};

function _spending( datasets: readonly DatasetDefinition[] ) {
	return datasets.find( ( dataset ) => dataset.id === DEMO_SPENDING_DATASET_ID );
}

/**
 * The review data of this browser, on a demo with the Category list that the starting view shows. Nothing is
 * stored until the visitor changes something. A list that is already there is left as the visitor made it.
 */
export function withDemoCategories( state: ReviewState, datasets: readonly DatasetDefinition[] ): ReviewState {
	if ( !_spending( datasets ) || state.lookups.some( ( lookup ) => lookup.id === DEMO_CATEGORY_LIST_ID ) ) {
		return state;
	}
	const taken = new Set( state.lookups.map( ( lookup ) => lookup.name.trim().toLocaleLowerCase() ) );
	const name  = LIST_NAMES.find( ( item ) => !taken.has( item.toLocaleLowerCase() ) );
	return name
		? { ...state, lookups: [ ...state.lookups, _list( name ) ], fields: [ ...state.fields, categoryField ] }
		: state;
}

function _overview( dataset: DatasetDefinition ): DashboardViewItem[] {
	const period: PreFilterCondition = { fieldId: "paidAt", operator: "pastDays", value: 30 };
	const spent: PreFilterCondition  = { fieldId: "direction", operator: "equals", value: "Out" };
	const card                       = { datasetId: dataset.id, filters: [ period ] };
	const table                      = defaultTableForDataset( dataset, "table-spending", "full" );
	return [
		{
			kind: "cards",
			id: "cards-spending",
			title: "Past 30 days",
			span: "full",
			cards: [
				{
					...card,
					id: "card-spent",
					name: "Spent",
					measure: { calc: "sum", fieldId: "amount" },
					money: "out",
				},
				{
					...card,
					id: "card-received",
					name: "Received",
					measure: { calc: "sum", fieldId: "amount" },
					money: "in",
				},
				{
					...card,
					id: "card-payments",
					name: "Payments made",
					measure: { calc: "count" },
					filters: [ period, spent ],
				},
			],
		},
		{
			kind: "chart",
			id: "chart-spending",
			title: "Spending by category, past 30 days",
			span: "full",
			config: {
				datasetId: dataset.id,
				mode: "summary",
				group: { fieldId: DEMO_CATEGORY_FIELD_ID },
				measure: { calc: "sum", fieldId: "amount" },
				groupAxis: "y",
				filters: [ period, spent ],
			},
		},
		tableItem( {
			...table,
			fields: table.fields
				.filter( ( field ) => field.fieldId !== "currency" )
				.map( ( field ) => {
					if ( field.fieldId === "paidAt" ) {
						return { ...field, width: 210 };
					}
					return field.fieldId === "amount" ? { ...field, numberPrefix: "RM " } : field;
				} ),
			reviewFieldIds: [ DEMO_CATEGORY_FIELD_ID ],
		} ),
	];
}

/** What a browser with no saved views opens on: on a demo the spending records, shown off. */
export function startingDashboardConfig( datasets: DatasetDefinition[] ): DashboardConfig {
	const spending = _spending( datasets );
	const config   = defaultDashboardConfig( datasets );
	return spending ? { ...config, views: [ { ...config.views[ 0 ], items: _overview( spending ) } ] } : config;
}
