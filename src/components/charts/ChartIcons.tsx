function Icon( { path }: { path: string } ) {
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
			<path d={ path } />
		</svg>
	);
}

export function ExpandIcon() {
	return <Icon path="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />;
}

export function ReloadIcon() {
	return <Icon path="M20 7v5h-5M20 12a8 8 0 1 0-2.34 5.66" />;
}
