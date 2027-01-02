"use client";
import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { drawWires, startHeroMotion, type HeroParts } from "./heroMotion";
import { useMotionAllowed } from "./motion";
import { formatAmount, SAMPLE_PAYMENTS } from "./samples";
import styles from "./welcome.module.css";

const ROWS = SAMPLE_PAYMENTS.slice( 0, 6 );

/** A sample message above a sample table, and the message becoming the table's first row. */
export default function HeroPicture() {
	const t                  = useTranslations( "welcome.hero" );
	const allowed            = useMotionAllowed();
	const pictureRef         = useRef<HTMLElement>( null );
	const messageRef         = useRef<HTMLDivElement>( null );
	const wiresRef           = useRef<SVGSVGElement>( null );
	const rowsRef            = useRef<HTMLTableSectionElement>( null );
	const replayRef          = useRef<() => void>( undefined );
	const [ first, ...rest ] = ROWS;

	useEffect( () => {
		const [ picture, message, wires, rows ] = [
			pictureRef.current,
			messageRef.current,
			wiresRef.current,
			rowsRef.current,
		];
		if ( !picture || !message || !wires || !rows ) {
			return;
		}
		const parts: HeroParts                  = { picture, message, wires, rows };
		const draw                              = () => drawWires( parts );
		const resizing                          = new ResizeObserver( draw );
		resizing.observe( picture );
		// The words move once the page's own font replaces the fallback.
		void document.fonts?.ready.then( draw );
		const motion                            = allowed
			? startHeroMotion( parts, {
					held: styles.held,
					flying: styles.flying,
					still: styles.still,
					chip: styles.chip,
				} )
			: null;
		replayRef.current                       = motion?.replay;
		return () => {
			resizing.disconnect();
			motion?.stop();
		};
	}, [ allowed ] );

	return (
		<figure ref={ pictureRef } className={ styles.picture } aria-label={ t( "picture" ) }>
			<div ref={ messageRef } className={ styles.toast }>
				<span>{ t( "sender" ) }</span>
				<b>
					{ t.rich( "message", {
						amount: () => <mark className={ styles.sweep }>{ formatAmount( first.amount ) }</mark>,
						merchant: () => <mark className={ styles.sweep }>{ first.merchant }</mark>,
					} ) }
				</b>
				{ allowed && (
					<button type="button" className={ styles.again } onClick={ () => replayRef.current?.() }>
						{ t( "again" ) }
					</button>
				) }
			</div>
			<svg ref={ wiresRef } className={ styles.wires } aria-hidden="true">
				<path />
				<path />
			</svg>
			<div className={ styles.app }>
				<table>
					<thead>
						<tr>
							<th>{ t( "merchant" ) }</th>
							<th>{ t( "category" ) }</th>
							<th className={ styles.number }>{ t( "amount" ) }</th>
						</tr>
					</thead>
					<tbody ref={ rowsRef } className={ styles.heroRows }>
						<tr>
							<td>
								<mark>{ first.merchant }</mark>
							</td>
							<td>
								<span className={ styles.late }>{ first.category }</span>
							</td>
							<td className={ styles.number }>
								<mark>{ formatAmount( first.amount ) }</mark>
							</td>
						</tr>
						{ rest.map( ( payment ) => (
							<tr key={ `${ payment.merchant } ${ payment.date }` }>
								<td>{ payment.merchant }</td>
								<td>{ payment.category }</td>
								<td className={ styles.number }>{ formatAmount( payment.amount ) }</td>
							</tr>
						) ) }
					</tbody>
				</table>
			</div>
		</figure>
	);
}
