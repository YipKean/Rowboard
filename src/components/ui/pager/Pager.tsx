"use client";
// Numbered pages between Previous and Next. The current page sits under a
// springy pill and opens in place as a field to type a page. The caller owns
// the page state, its announcement and the label naming what is paged.
import { animated, to, useSpring } from "@react-spring/web";
import { useTranslations } from "next-intl";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { Button } from "@/components/ui/button/Button";
import { MIN_PAGER_SLOTS, pagerItems } from "./pagerItems";
import styles from "./pager.module.css";

// Each page button is 44px with a 4px gap.
const SLOT_PITCH = 48;

// The Ngau calculator tab pill: the edge in front races ahead on a stiff
// spring and the edge behind follows on a looser one, so the pill stretches
// toward the new page and settles with a small bounce. Page slots are much
// narrower than ngau's tabs and a jump can cross six of them, so the pill is
// held between 0.8 and 2 slot widths: long jumps glide as one capsule instead
// of smearing across the numbers or squeezing to a sliver.
const LEADING_EDGE  = { mass: 0.7, tension: 340, friction: 24 };
const TRAILING_EDGE = { mass: 1.35, tension: 200, friction: 22 };
const MIN_STRETCH   = 0.8;
const MAX_STRETCH   = 2;
// When only the numbers shift, the pill stays and leans back this far first.
const NUDGE         = 14;
const SLIDE         = { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" };

function _slotBox( track: HTMLElement, page: number ) {
	const slot = track.querySelector<HTMLElement>( `[data-list="pages"] > [data-page="${ page }"]` );
	if ( !slot ) {
		return null;
	}
	return {
		left: slot.offsetLeft,
		right: slot.offsetLeft + slot.offsetWidth,
		top: slot.offsetTop,
		height: slot.offsetHeight,
	};
}

function _clamp( value: number, min: number, max: number ) {
	return Math.min( max, Math.max( min, value ) );
}

// The edge in front leads; the one behind stays within the stretch limits.
function _edges( left: number, right: number, slot: number, forward: number ) {
	const min = slot * MIN_STRETCH;
	const max = slot * MAX_STRETCH;
	return forward
		? { left: _clamp( left, right - max, right - min ), right }
		: { left, right: _clamp( right, left + min, left + max ) };
}

function _listBox( track: HTMLElement ) {
	const list = track.querySelector<HTMLElement>( '[data-list="pages"]' );
	return {
		listLeft: list?.offsetLeft ?? 0,
		listTop: list?.offsetTop ?? 0,
		listWidth: list?.offsetWidth ?? 0,
	};
}

function _positions( track: HTMLElement ) {
	const positions = new Map<string, number>();
	for ( const item of track.querySelectorAll<HTMLElement>( "[data-list] > [data-page]" ) ) {
		positions.set( `${ item.dataset.list }:${ item.dataset.page }`, item.offsetLeft );
	}
	return positions;
}

// Numbers that changed slot slide from where they were; newly listed ones
// fade in, from one slot back when the whole window shifted. The list and the
// pill's coloured copy of it move together.
function _slideNumbers( track: HTMLElement, before: Map<string, number>, shift: number ) {
	for ( const item of track.querySelectorAll<HTMLElement>( "[data-list] > [data-page]" ) ) {
		const was  = before.get( `${ item.dataset.list }:${ item.dataset.page }` );
		const from = was === undefined ? shift : was - item.offsetLeft;
		if ( was !== undefined && from === 0 ) {
			continue;
		}
		item.animate(
			[
				{ transform: `translateX(${ from }px)`, opacity: was === undefined ? 0 : 1 },
				{ transform: "none", opacity: 1 },
			],
			SLIDE
		);
	}
}

export default function Pager( {
	ref,
	label,
	currentPage,
	pageCount,
	onPage,
}: {
	ref?: Ref<HTMLElement>;
	label: string;
	currentPage: number;
	pageCount: number;
	onPage: ( page: number ) => void;
} ) {
	const t                   = useTranslations( "common.pager" );
	const hintId              = useId();
	const countId             = useId();
	// The typed page while the current page is being edited, otherwise null.
	const [ draft, setDraft ] = useState<string | null>( null );
	const editing             = draft !== null;
	const editRef             = useRef<HTMLInputElement>( null );
	// Return focus to the current page once an edit ends with Enter or Escape.
	const refocusRef          = useRef( false );
	const trackRef            = useRef<HTMLDivElement>( null );
	const shownRef            = useRef<number | null>( null );
	const positionsRef        = useRef( new Map<string, number>() );
	// How many page buttons fit between Previous and Next.
	const [ slots, setSlots ] = useState( MIN_PAGER_SLOTS );
	const [ pill, api ]       = useSpring( () => ( {
		left: 0,
		right: 0,
		top: 0,
		height: 0,
		// Where the list sits in the track, for the pill's copy of it.
		listLeft: 0,
		listTop: 0,
		listWidth: 0,
		opacity: 0,
		// Slot width and direction (1 forward, 0 back) for the edge limits.
		slot: 44,
		forward: 1,
	} ) );
	const items               = pagerItems( currentPage, pageCount, slots );

	useLayoutEffect( () => {
		const track          = trackRef.current;
		const target         = track && _slotBox( track, currentPage );
		if ( !track || !target ) {
			return;
		}
		const shown          = shownRef.current;
		shownRef.current     = currentPage;
		const paged          =
			shown !== null &&
			shown !== currentPage &&
			!window.matchMedia( "(prefers-reduced-motion: reduce)" ).matches;
		const slotWidth      = target.right - target.left;
		const atTarget       = Math.abs( pill.left.get() - target.left ) < 1;
		const forward        = atTarget ? currentPage > ( shown ?? 0 ) : target.left > pill.left.get();
		if ( paged ) {
			_slideNumbers( track, positionsRef.current, atTarget ? ( forward ? 1 : -1 ) * slotWidth : 0 );
		}
		positionsRef.current = _positions( track );
		api.set( { top: target.top, height: target.height, ..._listBox( track ), opacity: 1, slot: slotWidth } );
		if ( !paged ) {
			api.set( { left: target.left, right: target.right } );
			return;
		}
		api.set( { forward: forward ? 1 : 0 } );
		if ( atTarget ) {
			api.set( forward ? { left: target.left - NUDGE } : { right: target.right + NUDGE } );
		}
		api.start( {
			left: target.left,
			right: target.right,
			config: ( key ) => ( ( key === "right" ) === forward ? LEADING_EDGE : TRAILING_EDGE ),
		} );
	}, [ api, currentPage, pageCount, pill.left, slots ] );

	// List as many pages as fit, so "…" appears only when space runs out. A
	// resize moves every slot: the pill follows at once.
	useEffect( () => {
		const track    = trackRef.current;
		if ( !track ) {
			return;
		}
		const observer = new ResizeObserver( () => {
			setSlots( Math.max( MIN_PAGER_SLOTS, Math.floor( ( track.clientWidth + 4 ) / SLOT_PITCH ) ) );
			const page   = shownRef.current;
			const target = page && _slotBox( track, page );
			if ( target ) {
				positionsRef.current = _positions( track );
				api.set( { ...target, ..._listBox( track ) } );
			}
		} );
		observer.observe( track );
		return () => observer.disconnect();
	}, [ api ] );

	// Opening the edit selects the number, so typing replaces it. Closing it
	// with Enter or Escape puts focus back on the current page.
	useLayoutEffect( () => {
		if ( editing ) {
			editRef.current?.focus();
			editRef.current?.select();
			return;
		}
		if ( refocusRef.current ) {
			refocusRef.current = false;
			trackRef.current?.querySelector<HTMLElement>( '[aria-current="page"]' )?.focus();
		}
	}, [ editing, currentPage ] );

	const endEdit = ( jump: boolean ) => {
		const page         = Number( draft );
		refocusRef.current = true;
		setDraft( null );
		if ( jump && draft?.trim() && Number.isFinite( page ) ) {
			onPage( Math.min( pageCount, Math.max( 1, Math.round( page ) ) ) );
		}
	};

	const pillEdges = [ pill.left, pill.right, pill.slot, pill.forward ] as const;
	const pillLeft  = to( pillEdges, ( l, r, w, f ) => _edges( l, r, w, f ).left );
	const pillWidth = to( pillEdges, ( l, r, w, f ) => {
		const edge = _edges( l, r, w, f );
		return edge.right - edge.left;
	} );

	return (
		<nav ref={ ref } className={ styles.pager } aria-label={ label }>
			<Button
				type         ="button"
				className    ={ styles.step }
				aria-label   ={ t( "previousLabel" ) }
				aria-disabled={ currentPage === 1 || undefined }
				onClick      ={ () => onPage( currentPage - 1 ) }
			>
				{ t( "previous" ) }
			</Button>
			<div ref={ trackRef } className={ styles.track }>
				<ul className={ styles.pages } data-list="pages">
					{ items.map( ( item, index ) => {
						if ( item === "gap" ) {
							return (
								<li key={ `gap-${ index }` } className={ styles.gap } aria-hidden="true">
									…
								</li>
							);
						}
						const current = item === currentPage;
						return (
							<li
								key         ={ item }
								data-page   ={ item }
								data-current={ current || undefined }
								data-editing={ ( current && editing ) || undefined }
							>
								{ current && editing ? (
									<input
										ref             ={ editRef }
										className       ={ styles.edit }
										type            ="text"
										inputMode       ="numeric"
										enterKeyHint    ="go"
										autoComplete    ="off"
										aria-label      ={ t( "editLabel" ) }
										aria-describedby={ countId }
										value           ={ draft }
										onChange        ={ ( event ) => setDraft( event.target.value ) }
										onKeyDown       ={ ( event ) => {
											if ( event.key === "Enter" ) {
												event.preventDefault();
												endEdit( true );
											} else if ( event.key === "Escape" ) {
												endEdit( false );
											}
										} }
										onBlur          ={ () => setDraft( null ) }
									/>
								) : (
									<Button
										type            ="button"
										variant         ="quiet"
										className       ={ styles.number }
										aria-label      ={ t( "pageLabel", { page: item } ) }
										aria-current    ={ current ? "page" : undefined }
										aria-describedby={ current ? hintId : undefined }
										onClick         ={ () => ( current ? setDraft( String( item ) ) : onPage( item ) ) }
									>
										{ item }
									</Button>
								) }
							</li>
						);
					} ) }
				</ul>
				<span id={ countId } className={ styles.count }>
					{ t( "count", { count: pageCount } ) }
				</span>
				<span id={ hintId } className={ styles.visuallyHidden }>
					{ t( "editHint" ) }
				</span>
				{ /* Like ngau's pill, it carries its own copy of the labels in the
				    selected ink, lined up with the list, so a number takes the
				    accent exactly while the pill covers it. */ }
				<animated.div
					className  ={ styles.pill }
					data-pager-pill
					aria-hidden="true"
					style      ={ {
						opacity: pill.opacity,
						top: pill.top,
						height: pill.height,
						width: pillWidth,
						transform: pillLeft.to( ( left ) => `translateX(${ left }px)` ),
					} }
				>
					<animated.div
						className={ styles.pillPages }
						data-list="pill"
						style    ={ {
							width: pill.listWidth,
							transform: to(
								[ pillLeft, pill.top, pill.listLeft, pill.listTop ],
								( left, top, listLeft, listTop ) =>
									`translate(${ listLeft - left - 1 }px, ${ listTop - top - 1 }px)`
							),
						} }
					>
						{ items.map( ( item, index ) =>
							item === "gap" ? (
								<span key={ `gap-${ index }` } className={ styles.gap }>
									…
								</span>
							) : (
								<span
									key         ={ item }
									data-page   ={ item }
									data-current={ item === currentPage || undefined }
								>
									{ item === currentPage && editing ? "" : item }
								</span>
							)
						) }
					</animated.div>
				</animated.div>
			</div>
			<Button
				type         ="button"
				className    ={ styles.step }
				aria-label   ={ t( "nextLabel" ) }
				aria-disabled={ currentPage === pageCount || undefined }
				onClick      ={ () => onPage( currentPage + 1 ) }
			>
				{ t( "next" ) }
			</Button>
		</nav>
	);
}
