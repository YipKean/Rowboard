"use client";

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import Dropdown, { CheckMark } from "./Dropdown";
import { matchesSearch } from "./matchesSearch";
import type { SingleChoiceOption } from "./SingleChoiceDropdown";
import styles from "./dropdown.module.css";

type Props = {
	label: string;
	value: string;
	options: readonly SingleChoiceOption[];
	onChange: ( value: string ) => void;
	placeholder?: string;
	disabled?: boolean;
	showLabel?: boolean;
	className?: string;
};

/** The options a search leaves, the chosen one first so that it shows without scrolling. */
function searchOptions( options: readonly SingleChoiceOption[], value: string, query: string ) {
	const matches = options.filter( ( option ) => matchesSearch( option.label, query ) );
	return [
		...matches.filter( ( option ) => option.value === value ),
		...matches.filter( ( option ) => option.value !== value ),
	];
}

// Memoised, so moving the highlight renders two rows and not the whole list.
const SearchOption = memo( function SearchOption( {
	id,
	index,
	option,
	selected,
	active,
	onHighlight,
	onChoose,
}: {
	id: string;
	index: number;
	option: SingleChoiceOption;
	selected: boolean;
	active: boolean;
	onHighlight: ( index: number ) => void;
	onChoose: ( value: string ) => void;
} ) {
	return (
		<div
			id              ={ id }
			role            ="option"
			className       ={ styles.item }
			aria-selected   ={ selected }
			data-state      ={ selected ? "checked" : undefined }
			data-highlighted={ active ? "" : undefined }
			onPointerMove   ={ () => onHighlight( index ) }
			// The search box keeps the focus, so typing goes on after a click.
			onMouseDown     ={ ( event ) => event.preventDefault() }
			onClick         ={ () => onChoose( option.value ) }
		>
			<span className={ styles.itemLabel }>{ option.label }</span>
			{ selected && (
				<span className={ styles.indicator }>
					<CheckMark />
				</span>
			) }
		</div>
	);
} );

function SearchList( {
	label,
	value,
	options,
	onChange,
	onClose,
}: Pick<Props, "label" | "value" | "options" | "onChange"> & { onClose: () => void } ) {
	const t                     = useTranslations( "common.dropdown" );
	const listId                = useId();
	const inputRef              = useRef<HTMLInputElement>( null );
	const [ query, setQuery ]   = useState( "" );
	const [ active, setActive ] = useState( 0 );
	const found                 = useMemo( () => searchOptions( options, value, query ), [ options, value, query ] );
	const searchLabel           = t( "search", { label: label.toLowerCase() } );
	const optionId              = ( index: number ) => `${ listId }-${ index }`;

	useEffect( () => {
		// The popup takes focus for itself as it opens, so this waits until it has.
		const frame = window.requestAnimationFrame( () => {
			// On touch the on-screen keyboard would cover the list, so it waits for a tap.
			if ( !window.matchMedia( "(pointer: coarse)" ).matches ) {
				inputRef.current?.focus( { preventScroll: true } );
			}
		} );
		return () => window.cancelAnimationFrame( frame );
	}, [] );

	const choose = useCallback(
		( next: string ) => {
			if ( next !== value ) {
				onChange( next );
			}
			onClose();
		},
		[ value, onChange, onClose ]
	);

	function search( next: string ) {
		setQuery( next );
		setActive( 0 );
		inputRef.current?.closest( "[data-radix-menu-content]" )?.scrollTo( { top: 0 } );
	}

	function highlight( index: number ) {
		if ( !found[ index ] ) {
			return;
		}
		setActive( index );
		document.getElementById( optionId( index ) )?.scrollIntoView( { block: "nearest" } );
	}

	function handleKeys( event: KeyboardEvent<HTMLInputElement> ) {
		if ( event.key === "Escape" || event.key === "Tab" ) {
			return;
		}
		// Anything else is for the search, which the popup's own typeahead must not see.
		event.stopPropagation();
		if ( event.nativeEvent.isComposing || ![ "ArrowDown", "ArrowUp", "Enter" ].includes( event.key ) ) {
			return;
		}
		event.preventDefault();
		if ( event.key !== "Enter" ) {
			highlight( active + ( event.key === "ArrowDown" ? 1 : -1 ) );
			return;
		}
		if ( found[ active ] ) {
			choose( found[ active ].value );
		}
	}

	return (
		<>
			<div className={ styles.search }>
				<input
					ref                  ={ inputRef }
					type                 ="text"
					role                 ="combobox"
					value                ={ query }
					aria-label           ={ searchLabel }
					aria-expanded        ={ found.length > 0 }
					aria-controls        ={ listId }
					aria-autocomplete    ="list"
					aria-activedescendant={ found.length > 0 ? optionId( active ) : undefined }
					placeholder          ={ searchLabel }
					autoComplete         ="off"
					spellCheck           ={ false }
					onChange             ={ ( event ) => search( event.target.value ) }
					onKeyDown            ={ handleKeys }
				/>
			</div>
			<div id={ listId } role="listbox" aria-label={ label }>
				{ found.map( ( option, index ) => (
					<SearchOption
						key        ={ option.value }
						id         ={ optionId( index ) }
						index      ={ index }
						option     ={ option }
						selected   ={ option.value === value }
						active     ={ index === active }
						onHighlight={ setActive }
						onChoose   ={ choose }
					/>
				) ) }
			</div>
			{ found.length === 0 && (
				<div className={ styles.empty } role="status">
					{ t( "noMatches", { query } ) }
				</div>
			) }
		</>
	);
}

/** A single choice from a list too long to scan: the choice dropdown with a search box above the options. */
export default function SearchableDropdown( {
	label,
	value,
	options,
	onChange,
	placeholder,
	disabled,
	showLabel,
	className,
}: Props ) {
	const t              = useTranslations( "common.dropdown" );
	const selectedOption = options.find( ( option ) => option.value === value );
	return (
		<Dropdown
			label       ={ label }
			displayValue={
				selectedOption?.label ?? placeholder ?? t( "chooseOption", { label: label.toLowerCase() } )
			}
			disabled    ={ disabled }
			showLabel   ={ showLabel }
			className   ={ className }
			searchable
		>
			{ ( close ) => (
				<SearchList
					label   ={ label }
					value   ={ value }
					options ={ options }
					onChange={ onChange }
					onClose ={ close }
				/>
			) }
		</Dropdown>
	);
}
