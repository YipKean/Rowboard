"use client";
import { createContext, use, useMemo, useState } from "react";
import { ADDED_DATE, suggestedCategory, type Payment } from "./samples";

const MOST_ADDED = 12;

/** The payments a visitor added and the bar they chose. Nothing is stored: a reload starts over. */
export type ChartState = { added: readonly Payment[]; selected: string };
type ChartControls     = {
	chart: ChartState;
	add: ( payment: { merchant: string; amount: number }, noCategory: string ) => void;
	select: ( merchant: string ) => void;
};

const ChartContext = createContext<ChartControls | null>( null );

export function useChart() {
	const controls = use( ChartContext );
	if ( !controls ) {
		throw new Error( "The welcome page's chart needs its provider." );
	}
	return controls;
}

/** Lets the format tool put a payment in the chart further down the page. */
export function ChartProvider( { children }: { children: React.ReactNode } ) {
	const [ chart, setChart ] = useState<ChartState>( { added: [], selected: "Grocer Lane" } );
	const controls            = useMemo<ChartControls>(
		() => ( {
			chart,
			add: ( { merchant, amount }, noCategory ) =>
				setChart( ( { added } ) => ( {
					added: [
						{
							merchant,
							amount,
							category: suggestedCategory( merchant ) ?? noCategory,
							date: ADDED_DATE,
						},
						...added,
					].slice( 0, MOST_ADDED ),
					selected: merchant,
				} ) ),
			select: ( merchant ) => setChart( ( current ) => ( { ...current, selected: merchant } ) ),
		} ),
		[ chart ]
	);
	return <ChartContext value={ controls }>{ children }</ChartContext>;
}
