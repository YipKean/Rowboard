"use client";

import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import type {
	DatasetDefinition,
	DatasetFilter,
	FilterOperator,
	FilterOptions,
} from "@/lib/datasets/contracts";
import type { DashboardTableConfig } from "@/lib/dashboard/contracts";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import styles from "./dashboard.module.css";

export default function SourceFilterEditor( {
	table,
	dataset,
	filterOptions,
	updateTable,
}: {
	table: DashboardTableConfig;
	dataset: DatasetDefinition;
	filterOptions: FilterOptions;
	updateTable: ( id: string, update: ( table: DashboardTableConfig ) => DashboardTableConfig ) => void;
} ) {
	const t                  = useTranslations( "dashboard.settings" );
	const supportedFilters   = Object.entries( dataset.capabilities.filters ).filter(
		( [ fieldId ] ) => dataset.fields.find( ( field ) => field.id === fieldId )?.available !== false
	);
	const filterFieldOptions = ( currentId: string ) => [
		...supportedFilters.map( ( [ fieldId ] ) => ( {
			value: fieldId,
			label: dataset.fields.find( ( field ) => field.id === fieldId )?.label ?? fieldId,
		} ) ),
		...( dataset.fields.some( ( field ) => field.id === currentId && field.available === false )
			? [
					{
						value: currentId,
						label: t( "unavailableField", {
							field: dataset.fields.find( ( field ) => field.id === currentId )?.label ?? currentId,
						} ),
						disabled: true,
					},
				]
			: [] ),
	];
	const updateFilter       = ( index: number, changes: Partial<DatasetFilter> ) =>
		updateTable( table.id, ( current ) => ( {
			...current,
			filters: current.filters.map( ( filter, filterIndex ) =>
				filterIndex === index ? { ...filter, ...changes } : filter
			),
		} ) );
	const unusedFilterField  = supportedFilters.find(
		( [ fieldId ] ) => !table.filters.some( ( filter ) => filter.fieldId === fieldId )
	);
	return (
		<SettingsDisclosure title={ t( "filters" ) } hint={ t( "filtersHint" ) }>
			{ supportedFilters.length ? (
				<div className={ styles.filterList }>
					{ table.filters.map( ( filter, filterIndex ) => {
						const options = dataset.capabilities.filters[ filter.fieldId ] || [];
						const values  = filterOptions[ filter.fieldId ] ?? [];
						return (
							<div className={ styles.filterRow } key={ `${ table.id }-filter-${ filterIndex }` }>
								<SingleChoiceDropdown
									label   ={ t( "field" ) }
									value   ={ filter.fieldId }
									options ={ filterFieldOptions( filter.fieldId ) }
									onChange={ ( fieldId ) => {
										updateFilter( filterIndex, {
											fieldId,
											operator: dataset.capabilities.filters[ fieldId ]?.[ 0 ] ?? "equals",
										} );
									} }
								/>
								<SingleChoiceDropdown
									label   ={ t( "operator" ) }
									value   ={ filter.operator }
									options ={ options.map( ( operator ) => ( {
										value: operator,
										label: t( operator ),
									} ) ) }
									onChange={ ( value ) =>
										updateFilter( filterIndex, { operator: value as FilterOperator } )
									}
								/>
								{ values.length ? (
									<SingleChoiceDropdown
										label   ={ t( "value" ) }
										value   ={ filter.value }
										options ={ [ { value: "", label: t( "anyValue" ) }, ...values ] }
										onChange={ ( value ) => updateFilter( filterIndex, { value } ) }
									/>
								) : (
									<label>
										{ t( "value" ) }
										<input
											value   ={ filter.value }
											onChange={ ( event ) =>
												updateFilter( filterIndex, { value: event.target.value } )
											}
										/>
									</label>
								) }
								<Button
									variant   ="destructive"
									type      ="button"
									aria-label={ t( "removeFilter" ) }
									onClick   ={ () =>
										updateTable( table.id, ( current ) => ( {
											...current,
											filters: current.filters.filter(
												( _, itemIndex ) => itemIndex !== filterIndex
											),
										} ) )
									}
								>
									{ t( "remove" ) }
								</Button>
							</div>
						);
					} ) }
				</div>
			) : (
				<p className={ styles.tableHint }>{ t( "noFilters" ) }</p>
			) }
			{ unusedFilterField && (
				<Button
					type   ="button"
					onClick={ () =>
						updateTable( table.id, ( current ) => ( {
							...current,
							filters: [
								...current.filters,
								{
									fieldId: unusedFilterField[ 0 ],
									operator: unusedFilterField[ 1 ][ 0 ] || "equals",
									value: "",
								},
							],
						} ) )
					}
				>
					{ t( "addFilter" ) }
				</Button>
			) }
			<p className={ styles.tableHint }>{ t( "sourceOperations" ) }</p>
		</SettingsDisclosure>
	);
}
