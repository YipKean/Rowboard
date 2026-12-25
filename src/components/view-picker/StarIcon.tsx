import styles from "./viewPicker.module.css";

export default function StarIcon( { filled = false }: { filled?: boolean } ) {
	return (
		<svg className={ styles.starIcon } viewBox="0 0 24 24" aria-hidden="true">
			<path
				d   ="M12 3.8l2.55 5.17 5.7.83-4.12 4.02.97 5.68L12 16.82l-5.1 2.68.97-5.68-4.12-4.02 5.7-.83z"
				fill={ filled ? "currentColor" : "none" }
			/>
		</svg>
	);
}
