export function SortHandleIcon() {
	return (
		<svg width="20" height="24" viewBox="0 0 20 24" fill="currentColor" aria-hidden="true">
			{ [ 6, 12, 18 ].flatMap( ( y ) =>
				[ 7, 13 ].map( ( x ) => <circle key={ `${ x }:${ y }` } cx={ x } cy={ y } r="1.5" /> )
			) }
		</svg>
	);
}

export default function ActionIcon( {
	action,
}: {
	action: "edit" | "close" | "delete" | "back" | "add" | "undo" | "disclose";
} ) {
	const paths = {
		close: "m6 6 12 12 M18 6 6 18",
		edit: "m16 3 5 5-12 12-6 1 1-6Z M14 5l5 5",
		delete: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
		back: "m12 5-7 7 7 7 M5 12h15",
		add: "M12 5v14 M5 12h14",
		undo: "M8 4 3 9l5 5 M3 9h10a7 7 0 0 1 0 14",
		disclose: "m6 9 6 6 6-6",
	};
	return (
		<svg
			width         ="20"
			height        ="20"
			viewBox       ="0 0 24 24"
			fill          ="none"
			stroke        ="currentColor"
			strokeWidth   ="1.7"
			strokeLinecap ="round"
			strokeLinejoin="round"
			aria-hidden   ="true"
		>
			<path d={ paths[ action ] } />
		</svg>
	);
}
