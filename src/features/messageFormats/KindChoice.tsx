import { animated, to, useSpring } from "@react-spring/web";
import { useEffect, type ReactNode } from "react";
import { LEADING_EDGE, MIN_STRETCH, TRAILING_EDGE } from "@/components/ui/motion/pillSprings";
import styles from "./messageFormats.module.css";

/** Two or more buttons of which one is on, under a pill that springs to it. */
export default function KindChoice<Value extends string>( {
	label,
	value,
	options,
	disabled,
	onChange,
}: {
	label: string;
	value: Value;
	options: readonly { value: Value; label: ReactNode }[];
	disabled?: boolean;
	onChange: ( value: Value ) => void;
} ) {
	// The pill's edges, in percent of the row of equal places.
	const place         = 100 / options.length;
	const start         = options.findIndex( ( option ) => option.value === value ) * place;
	const [ pill, api ] = useSpring( () => ( { left: start, right: start + place } ) );

	useEffect( () => {
		const forward = start > pill.left.get();
		void api.start( {
			left: start,
			right: start + place,
			immediate: window.matchMedia( "(prefers-reduced-motion: reduce)" ).matches,
			config: ( key ) => ( ( key === "right" ) === forward ? LEADING_EDGE : TRAILING_EDGE ),
		} );
	}, [ api, pill.left, place, start ] );

	const clipPath = to( [ pill.left, pill.right ], ( left, right ) => {
		const narrowest = place * MIN_STRETCH;
		const from      = Math.min( Math.max( left, 0 ), 100 - narrowest );
		const until     = Math.min( Math.max( right, from + narrowest ), 100 );
		return `inset(0 ${ 100 - until }% 0 ${ from }% round 10px)`;
	} );

	return (
		<div className={ styles.choice } role="group" aria-label={ label }>
			{ options.map( ( option ) => (
				<button
					key         ={ option.value }
					type        ="button"
					disabled    ={ disabled }
					aria-pressed={ option.value === value }
					onClick     ={ () => onChange( option.value ) }
				>
					{ option.label }
				</button>
			) ) }
			{ /* The pill carries its own copy of the labels in white, so a label turns
			    white exactly while the pill covers it. */ }
			<animated.div className={ styles.choicePill } aria-hidden="true" style={ { clipPath } }>
				{ options.map( ( option ) => (
					<span key={ option.value }>{ option.label }</span>
				) ) }
			</animated.div>
		</div>
	);
}
