// The three places Rowboard can keep data. The part in orange is the visitor's data, and it moves into place.

export function BrowserPicture( { moving }: { moving: string } ) {
	return (
		<svg viewBox="0 0 240 120" aria-hidden="true">
			<rect x="30" y="12" width="180" height="100" rx="12" fill="#6546d7" />
			<path d="M30 36h180V24a12 12 0 0 0-12-12H42a12 12 0 0 0-12 12z" fill="#8a70ea" />
			<g fill="#18182f">
				<circle cx="44" cy="24" r="4" />
				<circle cx="57" cy="24" r="4" />
				<circle cx="70" cy="24" r="4" />
			</g>
			<g fill="#fff">
				<rect x="46" y="50" width="90" height="10" rx="3" />
				<rect x="46" y="70" width="90" height="10" rx="3" />
				<rect x="46" y="90" width="90" height="10" rx="3" />
			</g>
			<g className={ moving } fill="var(--mark-line)">
				<rect x="152" y="50" width="42" height="10" rx="3" />
				<rect x="152" y="70" width="42" height="10" rx="3" />
				<rect x="152" y="90" width="42" height="10" rx="3" />
			</g>
		</svg>
	);
}

export function ComputerPicture( { moving }: { moving: string } ) {
	return (
		<svg viewBox="0 0 240 120" aria-hidden="true">
			<rect x="22" y="14" width="126" height="80" rx="8" fill="#6546d7" />
			<rect x="31" y="23" width="108" height="62" rx="3" fill="#18182f" />
			<path d="M71 94h28l5 18H66z" fill="#8a70ea" />
			<g fill="#fff">
				<rect x="41" y="66" width="14" height="19" />
				<rect x="63" y="52" width="14" height="33" />
				<rect x="107" y="58" width="14" height="27" />
			</g>
			<rect className={ moving } x="85" y="34" width="14" height="51" fill="var(--mark)" />
			<rect x="172" y="34" width="46" height="78" rx="8" fill="#8a70ea" />
			<rect x="178" y="42" width="34" height="58" rx="2" fill="#18182f" />
			<g fill="#fff">
				<rect x="183" y="48" width="24" height="12" rx="2" />
				<rect x="183" y="80" width="24" height="12" rx="2" />
			</g>
			<rect className={ moving } x="183" y="64" width="24" height="12" rx="2" fill="var(--mark)" />
		</svg>
	);
}

export function VercelPicture( { moving }: { moving: string } ) {
	return (
		<svg viewBox="0 0 240 120" aria-hidden="true">
			<path d="M66 78a28 28 0 0 1 4-56 38 38 0 0 1 70-4 31 31 0 0 1 38 60z" fill="#6546d7" />
			<path d="M178 78a31 31 0 0 0 9-51 34 34 0 0 1-28 51z" fill="#8a70ea" />
			<g>
				<path d="M88 62v38c0 7 15 13 33 13s33-6 33-13V62z" fill="#fff" />
				<path d="M88 80c0 7 15 12 33 12s33-5 33-12v8c0 7-15 12-33 12s-33-5-33-12z" fill="#cfc4f6" />
				<ellipse className={ moving } cx="121" cy="62" rx="33" ry="12" fill="var(--mark)" />
			</g>
		</svg>
	);
}
