import { holdAtStart, watchReplay } from "./motion";

export type HeroParts   = {
	picture: HTMLElement;
	message: HTMLElement;
	wires: SVGSVGElement;
	rows: HTMLTableSectionElement;
};
export type HeroClasses = { held: string; flying: string; still: string; chip: string };
type Point              = [x: number, y: number];
type Trip               = { mark: HTMLElement; points: Point[] };

const TRAVEL      = "cubic-bezier(0.77, 0, 0.175, 1)";
const TRAVEL_MS   = 900;
const WIRE_HEIGHT = 48;

function _centre( element: Element, origin: DOMRect ): Point {
	const box = element.getBoundingClientRect();
	return [ box.left + box.width / 2 - origin.left, box.top + box.height / 2 - origin.top ];
}

/** Each marked part of the message with the cell it lands in: the amount, then the merchant. */
function _pairs( { message, rows }: HeroParts ): [HTMLElement, HTMLElement][] {
	const [ amount, merchant ]         = message.querySelectorAll( "mark" );
	const [ merchantCell, amountCell ] = rows.querySelectorAll( "mark" );
	return [
		[ amount, amountCell ],
		[ merchant, merchantCell ],
	];
}

/** Draws each line from a marked part of the message to its column. */
export function drawWires( parts: HeroParts ) {
	const origin = parts.wires.getBoundingClientRect();
	const paths  = parts.wires.querySelectorAll( "path" );
	for ( const [ index, [ mark, cell ] ] of _pairs( parts ).entries() ) {
		const from = _centre( mark, origin )[ 0 ].toFixed( 1 );
		const to   = _centre( cell, origin )[ 0 ].toFixed( 1 );
		paths[ index ]?.setAttribute(
			"d",
			`M${ from } 0C${ from } ${ WIRE_HEIGHT * 0.8 } ${ to } ${ WIRE_HEIGHT * 0.2 } ${ to } ${ WIRE_HEIGHT }`
		);
	}
}

function _trips( parts: HeroParts ): Trip[] {
	const origin    = parts.picture.getBoundingClientRect();
	const wires     = parts.wires.getBoundingClientRect();
	const paths     = parts.wires.querySelectorAll( "path" );
	const rowHeight = parts.rows.rows[ 0 ].offsetHeight;
	return _pairs( parts ).map( ( [ mark, cell ], index ) => {
		const points: Point[] = [ _centre( mark, origin ) ];
		const path            = paths[ index ];
		const length          = path.getTotalLength();
		for ( let step = 0; step <= 10 && length; step++ ) {
			const point = path.getPointAtLength( ( length * step ) / 10 );
			points.push( [ point.x + wires.left - origin.left, point.y + wires.top - origin.top ] );
		}
		// The first row still sits one row higher: aim for where it ends up.
		const [ x, y ]        = _centre( cell, origin );
		points.push( [ x, y + rowHeight ] );
		return { mark, points };
	} );
}

function _keyframes( points: Point[] ) {
	let distance    = 0;
	const distances = points.map( ( point, index ) => {
		const from = points[ Math.max( 0, index - 1 ) ];
		distance  += Math.hypot( point[ 0 ] - from[ 0 ], point[ 1 ] - from[ 1 ] );
		return distance;
	} );
	return points.map( ( [ x, y ], index ) => {
		const offset = distance ? distances[ index ] / distance : index / ( points.length - 1 );
		const move   = `translate(${ x - points[ 0 ][ 0 ] }px, ${ y - points[ 0 ][ 1 ] }px)`;
		return { offset, transform: `${ move } scale(${ 1 - 0.1 * offset })` };
	} );
}

function _wait( ms: number ) {
	return new Promise<void>( ( resolve ) => window.setTimeout( resolve, ms ) );
}

/**
 * The message turning into a row: its parts are marked, travel down their line, and land in a row that the
 * table makes room for. It plays each time the picture comes into view. Everything it holds back or adds is
 * put right by stop(), so the finished picture is always what stays.
 */
export function startHeroMotion( parts: HeroParts, classes: HeroClasses ) {
	const { picture, message, wires, rows } = parts;
	const loaded                            = performance.now();
	let chips: HTMLElement[]                = [];
	let run                                 = 0;
	let timer                               = 0;

	function settle() {
		run++;
		window.clearTimeout( timer );
		chips.forEach( ( chip ) => chip.remove() );
		chips = [];
		for ( const element of [ message, wires, rows ] ) {
			element.classList.remove( classes.held, classes.flying, classes.still );
		}
	}

	function hold() {
		settle();
		rows.style.setProperty( "--row", `${ rows.rows[ 0 ].offsetHeight }px` );
		rows.classList.add( classes.flying );
		for ( const element of [ message, wires, rows ] ) {
			holdAtStart( element, classes.held, classes.still );
		}
	}

	function send( { mark, points }: Trip, index: number ) {
		const origin     = picture.getBoundingClientRect();
		const box        = mark.getBoundingClientRect();
		const chip       = document.createElement( "span" );
		chip.className   = classes.chip;
		chip.textContent = mark.textContent;
		chip.setAttribute( "aria-hidden", "true" );
		Object.assign( chip.style, {
			left: `${ box.left - origin.left }px`,
			top: `${ box.top - origin.top }px`,
			width: `${ box.width }px`,
			height: `${ box.height }px`,
		} );
		picture.append( chip );
		chips.push( chip );
		return chip.animate( _keyframes( points ), {
			duration: TRAVEL_MS,
			delay: index * 80,
			easing: TRAVEL,
			fill: "both",
		} ).finished;
	}

	async function play() {
		const mine    = ++run;
		const current = () => mine === run;
		try {
			message.classList.remove( classes.held );
			await _wait( 650 );
			if ( !current() ) {
				return;
			}
			drawWires( parts );
			const landed = Promise.all( _trips( parts ).map( send ) );
			wires.animate( [ { clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0 0 0 0)" } ], {
				duration: TRAVEL_MS,
				easing: TRAVEL,
			} );
			wires.classList.remove( classes.held );
			await _wait( 350 );
			if ( !current() ) {
				return;
			}
			rows.classList.remove( classes.held );
			await landed;
		} catch {
			// The picture is only a picture: show it finished.
		}
		if ( current() ) {
			settle();
		}
	}

	function playAfter( ms: number ) {
		timer = window.setTimeout( () => void play(), ms );
	}

	const unwatch  = watchReplay(
		picture,
		0.55,
		// On the first visit the message itself arrives before its parts are marked.
		() => playAfter( Math.max( 200, 900 - ( performance.now() - loaded ) ) ),
		hold
	);
	let width      = picture.offsetWidth;
	const resizing = new ResizeObserver( () => {
		// A chip on its way would land beside its column.
		if ( picture.offsetWidth !== width && chips.length ) {
			settle();
		}
		width = picture.offsetWidth;
	} );
	resizing.observe( picture );

	return {
		replay() {
			hold();
			playAfter( 250 );
		},
		stop() {
			unwatch();
			resizing.disconnect();
			settle();
		},
	};
}
