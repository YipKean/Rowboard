// The saved workspace with a second view whose only unusual part is `operator` in one filter.
type SavedView = { items: { kind: string; datasetId?: string; fields?: { fieldId: string }[] }[] };

export function withFilteredView<Config extends { views: object[] }>(
	config: Config,
	operator: string,
	place: "table" | "chart",
	value?: string
) {
	const { items }             = config.views[ 0 ] as SavedView;
	const table                 = items.find( ( item ) => item.kind === "table" )!;
	const { datasetId, fields } = table;
	const { fieldId }           = fields![ 0 ];
	const condition             = {
		fieldId,
		operator,
		...( operator === "notIn" ? { values: [ "Excluded choice" ] } : value ? { value } : {} ),
	};
	const chart                 = {
		kind: "chart",
		id: "filtered-chart",
		title: "Filtered chart",
		span: "full",
		config: {
			datasetId,
			mode: "summary",
			groupAxis: "x",
			group: { fieldId },
			measure: { calc: "count" },
			filters: [ condition ],
		},
	};
	const preFilters            = [
		{ id: "filtered", label: "Filtered", enabled: operator !== "notIn", conditions: [ condition ] },
	];
	const second                = place === "chart" ? [ table, chart ] : [ { ...table, preFilters } ];
	return {
		...config,
		views: [ ...config.views, { id: "filtered-view", name: "Filtered view", items: second } ],
	};
}
