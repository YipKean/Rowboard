"use client";

import { useTranslations } from "next-intl";
import { useId, type Dispatch, type SetStateAction } from "react";
import { Button } from "@/components/ui/button/Button";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import editorStyles from "@/components/review/reviewEditor.module.css";
import {
	COUNT_CHOICE,
	changeGroupField,
	enableInterval,
	emptyInterval,
	fieldTypeOf,
	fieldsFor,
	intervalSizeValid,
	swapAxes,
	type ChartDraft,
} from "@/lib/charts/chartDraft";
import { MAX_DATE_INTERVAL_SIZE, type ChartDataset } from "@/lib/charts/chartTypes";
import styles from "./charts.module.css";

type Props = {
	dataset: ChartDataset | undefined;
	draft: ChartDraft;
	setDraft: Dispatch<SetStateAction<ChartDraft>>;
};

// The axis pickers, the swap, the calculation and the grouping interval: the
// part of the editor that changes with the display mode and the chosen fields.
export default function ChartAxisFields( { dataset, draft, setDraft }: Props ) {
	const t              = useTranslations( "charts" );
	const id             = useId();
	const summary        = draft.mode === "summary";
	const fields         = fieldsFor( dataset );
	const fieldOptions   = fields.map( ( field ) => ( { value: field.id, label: field.label } ) );
	const measureOptions = [
		{ value: COUNT_CHOICE, label: t( "countRecords" ) },
		...fields
			.filter( ( field ) => field.type === "number" )
			.map( ( field ) => ( { value: field.id, label: field.label } ) ),
	];
	const groupType      = fieldTypeOf( dataset, draft.groupFieldId );
	const bucketable     = summary && ( groupType === "date" || groupType === "number" );
	const sizeId         = `${ id }-size`;
	const sizeHintId     = `${ id }-size-hint`;
	const sizeInvalid    =
		draft.interval.size.trim() !== "" && !intervalSizeValid( draft.interval.size, groupType );
	const measureIsField = draft.measureChoice !== "" && draft.measureChoice !== COUNT_CHOICE;

	const axis = ( position: "x" | "y" ) => {
		const label        = t( position === "x" ? "axisX" : "axisY" );
		const holdsGroup   = summary && position === draft.groupAxis;
		const holdsMeasure = summary && !holdsGroup;
		let value          = position === "x" ? draft.xFieldId : draft.yFieldId;
		if ( holdsGroup ) {
			value = draft.groupFieldId;
		} else if ( holdsMeasure ) {
			value = draft.measureChoice;
		}
		return (
			<div className={ styles.axis }>
				<SingleChoiceDropdown
					label      ={ label }
					value      ={ value }
					options    ={ holdsMeasure ? measureOptions : fieldOptions }
					placeholder={ t( holdsMeasure ? "measurePlaceholder" : "fieldPlaceholder" ) }
					disabled   ={ !draft.datasetId }
					onChange   ={ ( next ) =>
						setDraft( ( current ) => {
							if ( holdsGroup ) {
								return changeGroupField( current, next );
							}
							if ( holdsMeasure ) {
								return { ...current, measureChoice: next };
							}
							return position === "x"
								? { ...current, xFieldId: next }
								: { ...current, yFieldId: next };
						} )
					}
				/>
				<small>
					{ t( holdsGroup ? "axisHintGroup" : holdsMeasure ? "axisHintMeasure" : "axisHintPoints" ) }
				</small>
			</div>
		);
	};

	return (
		<>
			<div className={ styles.axes }>
				{ axis( "x" ) }
				{ axis( "y" ) }
			</div>
			<div className={ styles.swapRow }>
				<Button type="button" disabled={ !draft.datasetId } onClick={ () => setDraft( swapAxes ) }>
					{ t( "swapAxes" ) }
				</Button>
			</div>
			{ summary && measureIsField && (
				<SingleChoiceDropdown
					label   ={ t( "calcLabel" ) }
					value   ={ draft.calc }
					options ={ [
						{ value: "sum", label: t( "calcSum" ) },
						{ value: "average", label: t( "calcAverage" ) },
					] }
					onChange={ ( next ) =>
						setDraft( ( current ) => ( { ...current, calc: next === "average" ? "average" : "sum" } ) )
					}
				/>
			) }
			{ bucketable && (
				<div className={ styles.grouping }>
					<SingleChoiceDropdown
						label   ={ t( "groupingLabel" ) }
						value   ={ draft.interval.enabled ? "interval" : "exact" }
						options ={ [
							{ value: "exact", label: t( "groupingExact" ) },
							{ value: "interval", label: t( "groupingInterval" ) },
						] }
						onChange={ ( next ) =>
							setDraft( ( current ) => ( {
								...current,
								interval: next === "interval" ? enableInterval( groupType ) : emptyInterval(),
							} ) )
						}
					/>
					{ draft.interval.enabled && (
						<>
							<label
								className={ `${ editorStyles.preFilterLabel } ${ styles.plainInput }` }
								htmlFor  ={ sizeId }
							>
								{ t( "intervalSize" ) }
								<input
									id              ={ sizeId }
									type            ="number"
									inputMode       ="decimal"
									step            ={ groupType === "date" ? 1 : "any" }
									min             ={ groupType === "date" ? 1 : undefined }
									max             ={ groupType === "date" ? MAX_DATE_INTERVAL_SIZE : undefined }
									value           ={ draft.interval.size }
									aria-invalid    ={ sizeInvalid || undefined }
									aria-describedby={ sizeHintId }
									onChange        ={ ( event ) =>
										setDraft( ( current ) => ( {
											...current,
											interval: { ...current.interval, size: event.target.value },
										} ) )
									}
								/>
							</label>
							{ groupType === "date" && (
								<SingleChoiceDropdown
									label   ={ t( "intervalUnit" ) }
									value   ={ draft.interval.unit }
									options ={ [
										{ value: "day", label: t( "unitDay" ) },
										{ value: "week", label: t( "unitWeek" ) },
										{ value: "month", label: t( "unitMonth" ) },
									] }
									onChange={ ( next ) =>
										setDraft( ( current ) => ( {
											...current,
											interval: {
												...current.interval,
												unit: next === "week" || next === "month" ? next : "day",
											},
										} ) )
									}
								/>
							) }
							<small
								id       ={ sizeHintId }
								className={ sizeInvalid ? editorStyles.formError : styles.fieldHint }
								role     ={ sizeInvalid ? "alert" : undefined }
							>
								{ sizeInvalid
									? t( "intervalSizeError" )
									: groupType === "date"
										? t( "intervalDateHint", { max: MAX_DATE_INTERVAL_SIZE } )
										: t( "intervalNumberHint" ) }
							</small>
						</>
					) }
				</div>
			) }
		</>
	);
}
