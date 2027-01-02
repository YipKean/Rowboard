"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useChart, type ChartState } from "./chartState";
import { holdAtStart, useMotionAllowed, watchReplay } from "./motion";
import { formatAmount, SAMPLE_PAYMENTS } from "./samples";
import { spending, type MerchantTotal } from "./spending";
import styles from "./welcome.module.css";

const BAR_HEIGHT = 170;
const RISE_MS    = 900;

/** A figure above the chart. It is underlined for a moment when it changes. */
function Tile( { label, value }: { label: string; value: string } ) {
	const ref      = useRef<HTMLDivElement>( null );
	const shownRef = useRef( value );
	const allowed  = useMotionAllowed();
	useEffect( () => {
		if ( shownRef.current === value ) {
			return;
		}
		shownRef.current = value;
		if ( allowed ) {
			const line = "inset 0 -4px #e49962";
			ref.current?.animate(
				[
					{ boxShadow: line },
					{ boxShadow: line, offset: 0.6 },
					{ boxShadow: "inset 0 -4px #e4996200" },
				],
				{ duration: 1600, easing: "ease" }
			);
		}
	}, [ allowed, value ] );
	return (
		<div ref={ ref }>
			<span>{ label }</span>
			<b>{ value }</b>
		</div>
	);
}

/** The chart as it should look now. A change made further up the page waits until the bars can be seen, so a
 * new bar rises in view. */
function useShownChart( chart: ChartState, allowed: boolean ) {
	const barsRef                 = useRef<HTMLDivElement>( null );
	const [ visible, setVisible ] = useState( false );
	const [ shown, setShown ]     = useState( chart );
	if ( shown !== chart && ( visible || !allowed ) ) {
		setShown( chart );
	}
	useEffect( () => {
		const bars = barsRef.current;
		if ( !bars ) {
			return;
		}
		const seen = new IntersectionObserver(
			( entries ) => setVisible( entries.at( -1 )?.isIntersecting ?? false ),
			{ threshold: 0.4 }
		);
		seen.observe( bars );
		return () => seen.disconnect();
	}, [] );
	return { barsRef, shown };
}

/** The bars rise from the baseline, one after another, each time the chart comes into view. */
function useRisingBars( barsRef: React.RefObject<HTMLDivElement | null>, allowed: boolean ) {
	useEffect( () => {
		const bars = barsRef.current;
		if ( !allowed || !bars ) {
			return;
		}
		let timer  = 0;
		const calm = () => {
			window.clearTimeout( timer );
			bars.classList.remove( styles.rising );
		};
		const stop = watchReplay(
			bars,
			0.4,
			() => {
				bars.classList.add( styles.rising );
				bars.classList.remove( styles.held );
				timer = window.setTimeout( calm, RISE_MS );
			},
			() => {
				calm();
				holdAtStart( bars, styles.held, styles.still );
			}
		);
		return () => {
			stop();
			calm();
			bars.classList.remove( styles.held );
		};
	}, [ allowed, barsRef ] );
}

/** The pointer under the chosen bar. It slides, so its place is measured and not laid out. */
function useTip( barsRef: React.RefObject<HTMLDivElement | null>, shown: ChartState ) {
	const tipRef = useRef<HTMLElement>( null );
	useLayoutEffect( () => {
		const bars     = barsRef.current;
		if ( !bars ) {
			return;
		}
		const place    = () => {
			const bar = bars.querySelector<HTMLElement>( "[aria-pressed=true]" );
			if ( bar && tipRef.current ) {
				tipRef.current.style.transform = `translateX(${ bar.offsetLeft + bar.offsetWidth / 2 }px)`;
			}
		};
		place();
		const resizing = new ResizeObserver( place );
		resizing.observe( bars );
		return () => resizing.disconnect();
	}, [ barsRef, shown ] );
	return tipRef;
}

function Bar( {
	bar,
	largest,
	index,
	chosen,
	onChoose,
}: {
	bar: MerchantTotal;
	largest: number;
	index: number;
	chosen: boolean;
	onChoose: () => void;
} ) {
	// Every bar is full height and slides up from behind the baseline, so no frame needs a new layout.
	const lowered = BAR_HEIGHT - Math.max( 2, ( bar.total / largest ) * BAR_HEIGHT );
	return (
		<button type="button" aria-pressed={ chosen } onClick={ onChoose }>
			<span className={ styles.column }>
				<span
					className={ styles.lift }
					style    ={
						{
							transform: `translateY(${ lowered.toFixed( 1 ) }px)`,
							"--turn": index,
						} as React.CSSProperties
					}
				>
					<span>{ formatAmount( bar.total ) }</span>
					<i />
				</span>
			</span>
			<span className={ styles.barName }>{ bar.merchant }</span>
		</button>
	);
}

/** Sample spending by merchant, with the records behind the chosen bar. */
export default function SpendChart() {
	const t                                       = useTranslations( "welcome.chart" );
	const allowed                                 = useMotionAllowed();
	const { chart, select }                       = useChart();
	const { barsRef, shown }                      = useShownChart( chart, allowed );
	const { payments, merchants, total, average } = spending( SAMPLE_PAYMENTS, shown.added );
	const largest                                 = Math.max( ...merchants.map( ( bar ) => bar.total ) );
	const recordsRef                              = useRef<HTMLTableSectionElement>( null );
	const tipRef                                  = useTip( barsRef, shown );
	useRisingBars( barsRef, allowed );

	function choose( merchant: string ) {
		if ( merchant !== shown.selected ) {
			select( merchant );
			recordsRef.current?.animate( [ { opacity: 0 }, { opacity: 1 } ], {
				duration: 200,
				easing: "ease-out",
			} );
		}
	}

	return (
		<div className={ styles.panel } id="chart">
			<div className={ styles.tiles }>
				<Tile label={ t( "total" ) } value={ formatAmount( total ) } />
				<Tile label={ t( "average" ) } value={ formatAmount( average ) } />
				<Tile label={ t( "count" ) } value={ String( payments.length ) } />
			</div>
			<div className={ styles.scroll }>
				<div ref={ barsRef } className={ styles.bars } role="group" aria-label={ t( "bars" ) }>
					{ merchants.map( ( bar, index ) => (
						<Bar
							key     ={ bar.merchant }
							bar     ={ bar }
							largest ={ largest }
							index   ={ index }
							chosen  ={ bar.merchant === shown.selected }
							onChoose={ () => choose( bar.merchant ) }
						/>
					) ) }
					<i ref={ tipRef } className={ styles.tip } aria-hidden="true" />
				</div>
			</div>
			<div className={ styles.behind } aria-live="polite">
				<h3>{ shown.selected }</h3>
				<table>
					<thead>
						<tr>
							<th>{ t( "date" ) }</th>
							<th>{ t( "category" ) }</th>
							<th className={ styles.number }>{ t( "amount" ) }</th>
						</tr>
					</thead>
					<tbody ref={ recordsRef }>
						{ payments
							.filter( ( payment ) => payment.merchant === shown.selected )
							.map( ( payment, index ) => (
								<tr key={ index }>
									<td>{ payment.date }</td>
									<td>{ payment.category }</td>
									<td className={ styles.number }>{ formatAmount( payment.amount ) }</td>
								</tr>
							) ) }
					</tbody>
				</table>
			</div>
		</div>
	);
}
