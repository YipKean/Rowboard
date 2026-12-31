import { useFormatter, useTranslations } from "next-intl";
import type { ChartResult } from "@/lib/charts/chartCalculations";
import {
	MAX_CHART_TITLE_LENGTH,
	type ChartConfig,
	type ChartDataset,
	type ChartField,
	type ChartFieldValue,
	type ChartInterval,
	type SummaryChartConfig,
} from "@/lib/charts/chartTypes";

const INTERVAL_KEYS = { day: "intervalDay", week: "intervalWeek", month: "intervalMonth" } as const;

// A field's prefix marks a currency or unit that prints before its numbers,
// always with two decimals.
function prefixed( value: number, prefix: string ) {
	return `${ prefix } ${ value.toFixed( 2 ) }`;
}

// Rounding hides float noise such as 57.99999999999999; the minus-zero guard
// keeps -0.001 from printing as "-0".
export function roundChartValue( value: number ) {
	return Math.round( value * 100 ) / 100 || 0;
}

export function useChartLabels( datasets: readonly ChartDataset[] ) {
	const t       = useTranslations( "charts" );
	const fieldOf = ( datasetId: string, fieldId: string ): ChartField | undefined =>
		datasets.find( ( dataset ) => dataset.id === datasetId )?.fields.find( ( field ) => field.id === fieldId );
	const format  = useFormatter();
	const number  = ( value: number ) => format.number( roundChartValue( value ), { maximumFractionDigits: 2 } );

	const fieldLabel = ( datasetId: string, fieldId: string ) => fieldOf( datasetId, fieldId )?.label ?? fieldId;

	const intervalText = ( interval: ChartInterval ) =>
		"unit" in interval
			? t( INTERVAL_KEYS[ interval.unit ], { size: interval.size } )
			: t( "intervalWidth", { size: String( interval.size ) } );

	const measureTitle = ( config: SummaryChartConfig ) => {
		if ( config.measure.calc === "count" ) {
			return t( "measureCount" );
		}
		const field = fieldLabel( config.datasetId, config.measure.fieldId );
		return config.measure.calc === "sum" ? t( "measureSum", { field } ) : t( "measureAverage", { field } );
	};

	const groupTitle = ( config: SummaryChartConfig ) => {
		const field = fieldLabel( config.datasetId, config.group.fieldId );
		return config.group.interval
			? t( "groupWithInterval", { field, interval: intervalText( config.group.interval ) } )
			: field;
	};

	const generatedTitle = ( config: ChartConfig ) =>
		( config.mode === "summary"
			? t( "titleSummary", {
					measure: measureTitle( config ),
					group: fieldLabel( config.datasetId, config.group.fieldId ),
				} )
			: t( "titleIndividual", {
					y: fieldLabel( config.datasetId, config.yFieldId ),
					x: fieldLabel( config.datasetId, config.xFieldId ),
				} )
		).slice( 0, MAX_CHART_TITLE_LENGTH );

	// A prefixed field keeps its prefix; every other number is rounded.
	const formatField = ( datasetId: string, fieldId: string, value: ChartFieldValue | undefined ) => {
		if ( typeof value === "number" && Number.isFinite( value ) ) {
			const prefix = fieldOf( datasetId, fieldId )?.prefix;
			return prefix ? prefixed( value, prefix ) : number( value );
		}
		return typeof value === "string" && value ? value : null;
	};

	// One formatter per chart, so its labels agree: a prefixed field keeps its prefix,
	// other measures show whole numbers when every value is whole and two
	// decimals otherwise, never a mix such as 31.2 beside 31.44.
	const measureFormatter = ( config: SummaryChartConfig, groups: readonly { value: number | null }[] ) => {
		const whole  = groups.every(
			( group ) => group.value === null || Number.isInteger( roundChartValue( group.value ) )
		);
		const fixed  = ( value: number ) =>
			format.number( roundChartValue( value ), { minimumFractionDigits: 2, maximumFractionDigits: 2 } );
		const prefix =
			config.measure.calc === "count"
				? undefined
				: fieldOf( config.datasetId, config.measure.fieldId )?.prefix;
		return ( value: number | null ) => {
			if ( value === null ) {
				return t( "noValue" );
			}
			if ( config.measure.calc === "count" ) {
				return number( value );
			}
			if ( prefix ) {
				return prefixed( value, prefix );
			}
			return whole ? number( value ) : fixed( value );
		};
	};

	// The accessible name of a static chart: what it plots and its extreme.
	const summaryOf = ( title: string, config: ChartConfig, result: ChartResult ) => {
		if ( result.status !== "ok" ) {
			return title;
		}
		if ( result.mode === "individual" && config.mode === "individual" ) {
			return t( "pointsSummary", {
				title,
				y: fieldLabel( config.datasetId, config.yFieldId ),
				x: fieldLabel( config.datasetId, config.xFieldId ),
				points: result.points.length,
				records: result.recordCount,
			} );
		}
		if ( result.mode !== "summary" || config.mode !== "summary" ) {
			return title;
		}
		let highest: ( typeof result.groups )[number] | null = null;
		for ( const group of result.groups ) {
			if ( group.value !== null && ( !highest || group.value > ( highest.value ?? -Infinity ) ) ) {
				highest = group;
			}
		}
		const formatMeasure                                  = measureFormatter( config, result.groups );
		return t( "panelSummary", {
			title,
			measure: measureTitle( config ),
			group: groupTitle( config ),
			groups: result.groups.length,
			records: result.recordCount,
			top: highest ? `${ highest.label } ${ formatMeasure( highest.value ) }` : "none",
		} );
	};

	return {
		fieldLabel,
		intervalText,
		measureTitle,
		groupTitle,
		generatedTitle,
		formatField,
		measureFormatter,
		formatNumber: number,
		summaryOf,
	};
}
