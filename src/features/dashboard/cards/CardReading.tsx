"use client";
import { useFormatter, useTranslations } from "next-intl";
import type { DecimalText } from "@/lib/decimal";
import { roundChartValue } from "@/components/charts/useChartLabels";
import { calculateSummaryCard, type SummaryCard } from "@/lib/cards/summaryCards";
import { cardCoverage } from "@/lib/cards/cardCoverage";
import type { ChartDataset, ChartRecordsState } from "@/lib/charts/chartTypes";
import { useZone } from "@/lib/dashboard/useTimeZone";
import { formatCurrency } from "@/lib/i18n/format";
import styles from "./cards.module.css";

const date = new Intl.DateTimeFormat( "en-GB", { day: "numeric", month: "short", timeZone: "UTC" } );
function _day( day: string ) {
	return date.format( new Date( day + "T00:00:00Z" ) );
}

function _savedTime( value: string, timeZone: string ) {
	if ( Number.isNaN( Date.parse( value ) ) ) {
		return value;
	}
	const format = new Intl.DateTimeFormat( "en-GB", {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
		timeZone,
	} );
	return format.format( new Date( value ) );
}

function _moneyText( value: number | DecimalText, currency: string ) {
	return Number.isFinite( Number( value ) ) ? formatCurrency( value, currency ) : null;
}

type Props = {
	card: SummaryCard;
	dataset?: ChartDataset;
	state: ChartRecordsState | null;
	breakdown?: boolean;
};

export function CardReading( { card, dataset, state, breakdown = false }: Props ) {
	const t                    = useTranslations( "cards" );
	const format               = useFormatter();
	const { today, zone }      = useZone();
	if ( !dataset || !state ) {
		return <span className={ styles.warning }>{ t( dataset ? "repairCard" : "datasetMissing" ) }</span>;
	}
	if ( state.status === "unavailable" ) {
		return (
			<span className={ styles.warning }>
				{ t( state.reason === "connection-required" ? "connectionRequired" : "readFailed" ) }
			</span>
		);
	}
	if ( state.status === "loading" || !today ) {
		return <span className={ styles.cardMeta }>{ t( "loading" ) }</span>;
	}
	const { coverage, ranges } = cardCoverage( card, dataset, state, today );
	const result               = calculateSummaryCard( state.records, card, dataset, today );
	const {
		value,
		currency,
		usableCount,
		missingAmountCount,
		unknownDirectionCount,
		missingCurrencyCount,
		unknownCurrencyCount,
	} = result;
	const unknown              = missingCurrencyCount + unknownCurrencyCount;
	const period               =
		ranges
			.map( ( { label, start, end } ) => {
				const text =
					start && end
						? t( "range", { start: _day( start ), end: _day( end ) } )
						: start
							? t( "fromDay", { day: _day( start ) } )
							: t( "throughDay", { day: _day( end! ) } );
				return ranges.length > 1 || label !== "Received" ? label + " · " + text : text;
			} )
			.join( " · " ) || t( "allRecords" );
	const measure              = card.measure;
	const prefix               =
		measure.calc !== "count" && dataset.fields.find( ( field ) => field.id === measure.fieldId )?.prefix;
	function headline() {
		if ( coverage.notReached || ( coverage.incomplete && !result.count ) ) {
			return "–";
		}
		if ( value === null ) {
			if ( unknown && !usableCount ) {
				return t( "noCurrency" );
			}
			return missingAmountCount ? t( "noAmounts" ) : "–";
		}
		if ( currency ) {
			return _moneyText( value, currency ) ?? t( "overflow" );
		}
		if ( typeof value !== "number" || !Number.isFinite( value ) ) {
			return t( "overflow" );
		}
		const number = roundChartValue( value );
		return prefix
			? prefix + " " + number.toFixed( 2 )
			: format.number( number, { maximumFractionDigits: 2 } );
	}
	const display              = headline();
	const status: string[]     = [];
	if ( state.stale ) {
		status.push( t( "stale" ) );
	}
	if ( state.savedAt ) {
		status.push( t( "saved", { time: _savedTime( state.savedAt, zone ) } ) );
	}
	if ( coverage.incomplete ) {
		status.push(
			coverage.notReached
				? t( "periodNotReached" )
				: coverage.oldest
					? t( ranges.length ? "onlySince" : "newest", {
							count: coverage.loaded,
							date: _day( coverage.oldest ),
						} )
					: t( "partial", { count: coverage.loaded } )
		);
	}
	const excluded: string[]   = [];
	if ( missingAmountCount ) {
		excluded.push( t( "missingAmounts", { count: missingAmountCount } ) );
	}
	if ( unknownDirectionCount ) {
		excluded.push( t( "unknownDirections", { count: unknownDirectionCount } ) );
	}
	if ( unknown ) {
		excluded.push( t( "unknownCurrencies", { count: unknown } ) );
	}
	const otherAmounts         = result.otherCurrencies.map( ( other ) => {
		const amount = _moneyText( other.value, other.currency );
		return amount === null ? t( "overflow" ) : t( "notAdded", { value: amount } );
	} );
	const skipped              = missingAmountCount + unknownDirectionCount + unknown;
	// The card has room for one total of what it left out. The editor preview lists every reason.
	const notCounted           = skipped ? [ t( "notCounted", { count: skipped } ) ] : [];
	const warnings             = [ ...status, ...( breakdown ? excluded : notCounted ), ...otherAmounts ];
	return (
		<>
			<strong
				className  ={ styles.value }
				data-length={ display.length > 16 ? "long" : display.length > 10 ? "medium" : "short" }
			>
				{ display }
			</strong>
			<span className={ `${ styles.cardMeta } ${ styles.facts }` }>
				<span>{ period }</span>
				{ !breakdown && <span>{ t( "contributors", { count: usableCount } ) }</span> }
			</span>
			{ breakdown && (
				<span className={ styles.cardMeta }>
					{ t( "counted", { used: usableCount, total: result.count } ) }
				</span>
			) }
			{ !!warnings.length && (
				<span className={ styles.warnings }>
					{ warnings.map( ( warning, i ) => (
						<span className={ styles.warning } key={ i }>
							{ warning }
						</span>
					) ) }
				</span>
			) }
		</>
	);
}
