"use client";

import { useEffect, useId, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import ChartFilterEditor from "@/components/charts/ChartFilterEditor";
import { conditionDraft, conditionOf, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import { checkSummaryCard, moneyEligibleFieldIds, type SummaryCard } from "@/lib/cards/summaryCards";
import type { ChartDataset, ChartRecordsState } from "@/lib/charts/chartTypes";
import type { ReviewField } from "../review/model/reviewState";
import { CardReading } from "./CardReading";
import styles from "./cards.module.css";

type CardState = ChartRecordsState & { stale?: boolean };

const moneyModes = [
	{ money: "out", sum: "moneyOut", average: "averageOut" },
	{ money: "in", sum: "moneyIn", average: "averageIn" },
	{ money: "net", sum: "moneyNet", average: "averageNet" },
] as const;

/** An amount field offers its money directions here, so the editor needs no separate money choice. */
function _measureOptions(
	fields: ChartDataset["fields"],
	eligible: readonly string[],
	t: ReturnType<typeof useTranslations<"cards">>
) {
	const options = fields.flatMap( ( field ) => {
		if ( !eligible.includes( field.id ) ) {
			return [
				{ value: `sum::${ field.id }`, label: `${ t( "sum" ) } ${ field.label }` },
				{ value: `average::${ field.id }`, label: `${ t( "average" ) } ${ field.label }` },
			];
		}
		const suffix = fields.length > 1 ? " · " + field.label : "";
		return ( [ "sum", "average" ] as const ).flatMap( ( calc ) =>
			moneyModes.map( ( mode ) => ( {
				value: `${ calc }:${ mode.money }:${ field.id }`,
				label: t( mode[ calc ] ) + suffix,
			} ) )
		);
	} );
	return [ { value: "count", label: t( "count" ) }, ...options ];
}

type Props = {
	mode: "create" | "edit";
	chartDatasets: readonly ChartDataset[];
	reviewFields: readonly ReviewField[];
	source: ( card: SummaryCard ) => CardState;
	initial: SummaryCard;
	opener: HTMLElement | null;
	onPreview: ( card: SummaryCard | null ) => void;
	onSave: ( card: SummaryCard ) => void;
	onClose: () => void;
	canRemove: boolean;
	onRemove: () => void;
	fallbackFocus: RefObject<HTMLElement | null>;
};

export default function CardEditor( {
	mode,
	chartDatasets,
	reviewFields,
	source,
	initial,
	opener,
	onPreview,
	onSave,
	onClose,
	canRemove,
	onRemove,
	fallbackFocus,
}: Props ) {
	const t                                 = useTranslations( "cards" );
	const id                                = useId();
	const [ opened ]                        = useState( () => initial );
	const [ draft, setDraft ]               = useState( opened );
	const [ filterDrafts, setFilterDrafts ] = useState<ConditionDraft[]>( () =>
		opened.filters.map( conditionDraft )
	);
	const dataset                           = chartDatasets.find( ( candidate ) => candidate.id === draft.datasetId );
	const eligible                          = dataset
		? moneyEligibleFieldIds(
				dataset,
				reviewFields.filter( ( field ) => field.datasetId === dataset.id )
			)
		: [];
	const numericFields                     = dataset?.fields.filter( ( field ) => field.type === "number" ) ?? [];
	const candidateFilters                  =
		dataset && filterDrafts.map( ( filter ) => conditionOf( filter, dataset.filterFields ) );
	const fieldId                           = draft.measure.calc === "count" ? undefined : draft.measure.fieldId;
	const fieldLabel                        = numericFields.find( ( field ) => field.id === fieldId )?.label ?? "";
	const defaultName                       = (
		draft.money === "out"
			? t( "defaultSpent" )
			: draft.money === "in"
				? t( "defaultReceived" )
				: draft.money === "net"
					? t( "defaultNet" )
					: draft.measure.calc === "count"
						? t( "defaultCount" )
						: ( draft.measure.calc === "sum" ? t( "defaultTotal" ) : t( "defaultAverage" ) ) +
							" " +
							fieldLabel
	).slice( 0, 40 );
	const candidate                         = { ...draft, name: draft.name.trim() || defaultName, filters: candidateFilters };
	const checked                           = dataset
		? checkSummaryCard(
				candidate,
				dataset,
				reviewFields.filter( ( field ) => field.datasetId === dataset.id )
			)
		: null;
	const state                             = checked?.ok ? source( checked.card ) : null;
	const previewKey                        = JSON.stringify( checked?.ok ? checked.card : null );
	useEffect( () => onPreview( JSON.parse( previewKey ) ), [ previewKey, onPreview ] );

	function changeMeasure( value: string ) {
		if ( value === "count" ) {
			setDraft( ( current ) => ( { ...current, measure: { calc: "count" }, money: undefined } ) );
			return;
		}
		const [ calc, mode, ...parts ] = value.split( ":" );
		const fieldId                  = parts.join( ":" );
		if ( !fieldId || ( calc !== "sum" && calc !== "average" ) ) {
			return;
		}
		const money                    = moneyModes.find( ( item ) => item.money === mode )?.money;
		setDraft( ( current ) => ( { ...current, measure: { calc, fieldId }, money } ) );
	}

	function changeDataset( datasetId: string ) {
		const nextDataset  = chartDatasets.find( ( item ) => item.id === datasetId );
		if ( !nextDataset ) {
			return;
		}
		const nextNumeric  = [
			...nextDataset.fields.filter( ( field ) => field.type === "number" ),
			...reviewFields.filter( ( field ) => field.datasetId === nextDataset.id && field.type === "number" ),
		][ 0 ];
		const nextEligible = moneyEligibleFieldIds(
			nextDataset,
			reviewFields.filter( ( field ) => field.datasetId === nextDataset.id )
		);
		setFilterDrafts( [] );
		setDraft( ( current ) => ( {
			...current,
			datasetId,
			measure: nextNumeric ? { calc: "sum", fieldId: nextNumeric.id } : { calc: "count" },
			...( nextNumeric && nextEligible.includes( nextNumeric.id )
				? { money: "out" as const }
				: { money: undefined } ),
			filters: [],
		} ) );
	}

	function updateFilters( next: ConditionDraft[] ) {
		setFilterDrafts( next );
	}

	function measureValue() {
		if ( draft.measure.calc === "count" ) {
			return "count";
		}
		const { calc, fieldId } = draft.measure;
		const money             = eligible.includes( fieldId ) ? ( draft.money ?? "out" ) : "";
		return `${ calc }:${ money }:${ fieldId }`;
	}

	function saveDraft() {
		if ( checked?.ok ) {
			onSave( checked.card );
		}
	}

	const error =
		checked && !checked.ok
			? checked.error
			: !dataset
				? "dataset-unavailable"
				: !candidateFilters
					? "filters-invalid"
					: null;
	return (
		<Modal
			title        ={ t( mode === "create" ? "addTitle" : "editTitle" ) }
			opener       ={ opener }
			fallbackFocus={ fallbackFocus }
			onClose      ={ onClose }
			className    ={ `${ styles.editorModal }` }
			footer       ={
				<>
					{ error && (
						<p id={ `${ id }-error` } className={ styles.error } role="status">
							{ t( "repairCard" ) }
						</p>
					) }
					{ mode === "edit" && canRemove && (
						<Button
							type     ="button"
							variant  ="destructive"
							className={ styles.removeCard }
							onClick  ={ onRemove }
						>
							{ t( "removeCard" ) }
						</Button>
					) }
					<Button type="button" onClick={ onClose }>
						{ t( "cancel" ) }
					</Button>
					<Button
						variant         ="primary"
						type            ="button"
						disabled        ={ !checked?.ok }
						aria-describedby={ error ? `${ id }-error` : undefined }
						onClick         ={ saveDraft }
					>
						{ t( mode === "create" ? "addToView" : "save" ) }
					</Button>
				</>
			}
		>
			<div className={ styles.editorLayout }>
				<section className={ styles.preview } aria-labelledby={ `${ id }-preview` }>
					<h3 id={ `${ id }-preview` }>{ t( "preview" ) }</h3>
					<div className={ styles.metric }>
						<CardReading
							card   ={ checked?.ok ? checked.card : draft }
							state  ={ state }
							dataset={ dataset }
							breakdown
						/>
					</div>
				</section>
				<div className={ styles.settings }>
					<label>
						{ t( "nameLabel" ) }
						<input
							value      ={ draft.name }
							maxLength  ={ 40 }
							placeholder={ defaultName }
							onChange   ={ ( event ) =>
								setDraft( ( current ) => ( { ...current, name: event.target.value } ) )
							}
						/>
					</label>
					{ ( chartDatasets.length > 1 || !dataset ) && (
						<SingleChoiceDropdown
							label   ={ t( "datasetLabel" ) }
							value   ={ draft.datasetId }
							options ={ chartDatasets.map( ( item ) => ( { value: item.id, label: item.label } ) ) }
							onChange={ changeDataset }
						/>
					) }
					<SingleChoiceDropdown
						label   ={ t( "measureLabel" ) }
						value   ={ measureValue() }
						options ={ _measureOptions( numericFields, eligible, t ) }
						onChange={ changeMeasure }
					/>
					{ dataset && (
						<div className={ styles.editorFilters }>
							<ChartFilterEditor
								fields    ={ dataset.filterFields }
								conditions={ filterDrafts }
								context   ="production"
								copy      ="cards"
								onChange  ={ updateFilters }
							/>
						</div>
					) }
				</div>
			</div>
		</Modal>
	);
}
