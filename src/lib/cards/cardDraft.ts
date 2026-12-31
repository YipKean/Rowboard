import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { PreFilterCondition } from "@/lib/dashboard/preFilters";
import type { SummaryCard, SummaryCardReviewField } from "./summaryCards";
import { moneyEligibleFieldIds } from "./summaryCards";

export const MAX_SUMMARY_CARD_NAME_LENGTH = 40;

type ScopedReviewField = SummaryCardReviewField & { datasetId?: string };

function fieldsForDataset( dataset: DatasetDefinition, reviewFields: readonly ScopedReviewField[] ) {
	return reviewFields.filter( ( field ) => field.datasetId === undefined || field.datasetId === dataset.id );
}

function dateCondition( fieldId: string ): PreFilterCondition {
	return { fieldId, operator: "pastDays", value: 30 };
}

export function dateConditionsOnly( filters: readonly PreFilterCondition[] ): PreFilterCondition[] {
	return filters
		.filter(
			( filter ) =>
				filter.operator === "pastDays" ||
				filter.operator === "thisMonth" ||
				filter.operator === "lastMonth" ||
				filter.operator === "before" ||
				filter.operator === "after"
		)
		.map( ( filter ) => ( { ...filter } ) );
}

function numericFieldIds( dataset: DatasetDefinition, reviewFields: readonly ScopedReviewField[] ) {
	return [
		...dataset.fields
			.filter( ( field ) => field.type === "number" && field.available !== false && !field.detailOnly )
			.map( ( field ) => field.id ),
		...fieldsForDataset( dataset, reviewFields )
			.filter( ( field ) => field.type === "number" )
			.map( ( field ) => field.id ),
	];
}

function defaultMeasure( dataset: DatasetDefinition, reviewFields: readonly ScopedReviewField[] ) {
	const moneyDataset   = {
		id: dataset.id,
		label: dataset.label,
		fields: dataset.fields
			.filter(
				( field ) =>
					( field.type === "number" || field.type === "text" || field.type === "date" ) &&
					field.available !== false &&
					!field.detailOnly
			)
			.map( ( field ) => ( {
				id: field.id,
				label: field.label,
				type: field.type as "number" | "text" | "date",
			} ) ),
		filterFields: [],
		money: dataset.money,
	};
	const moneyFieldId   = moneyEligibleFieldIds( moneyDataset, fieldsForDataset( dataset, reviewFields ) )[ 0 ];
	if ( moneyFieldId ) {
		return { measure: { calc: "sum" as const, fieldId: moneyFieldId }, money: "out" as const };
	}
	const numericFieldId = numericFieldIds( dataset, reviewFields )[ 0 ];
	return numericFieldId
		? { measure: { calc: "sum" as const, fieldId: numericFieldId } }
		: { measure: { calc: "count" as const } };
}

export function defaultSummaryCard(
	id: string,
	dataset: DatasetDefinition,
	reviewFields: readonly ScopedReviewField[] = []
): SummaryCard {
	const scopedReviewFields = fieldsForDataset( dataset, reviewFields );
	const defaults           = defaultMeasure( dataset, scopedReviewFields );
	const dateFieldId        =
		dataset.fields.find(
			( field ) =>
				field.id === dataset.capabilities.newestFirstBy &&
				field.type === "date" &&
				field.available !== false &&
				!field.detailOnly
		)?.id ??
		dataset.fields.find(
			( field ) => field.type === "date" && field.available !== false && !field.detailOnly
		)?.id ??
		scopedReviewFields.find( ( field ) => field.type === "date" )?.id;
	const filters            = dateFieldId ? [ dateCondition( dateFieldId ) ] : [];
	return { id, name: "", datasetId: dataset.id, ...defaults, filters };
}

export function additionalSummaryCard(
	id: string,
	previous: SummaryCard,
	dataset: DatasetDefinition,
	reviewFields: readonly ScopedReviewField[] = []
): SummaryCard {
	const defaults = defaultMeasure( dataset, fieldsForDataset( dataset, reviewFields ) );
	return {
		id,
		name: "",
		datasetId: dataset.id,
		...defaults,
		filters: dateConditionsOnly( previous.filters ),
	};
}

function measureName( card: SummaryCard, dataset: DatasetDefinition ) {
	if ( card.money === "out" ) {
		return "Total spent";
	}
	if ( card.money === "in" ) {
		return "Total received";
	}
	if ( card.money === "net" ) {
		return "Net total";
	}
	if ( card.measure.calc === "count" ) {
		return "Count";
	}
	const { fieldId } = card.measure;
	const label       = dataset.fields.find( ( field ) => field.id === fieldId )?.label ?? fieldId;
	return card.measure.calc === "sum" ? `Total ${ label }` : `Average ${ label }`;
}

export function resolveSummaryCardName( card: SummaryCard, dataset: DatasetDefinition ): SummaryCard {
	const name = card.name.trim() || measureName( card, dataset );
	return { ...card, name: name.slice( 0, MAX_SUMMARY_CARD_NAME_LENGTH ) };
}
