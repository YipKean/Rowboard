"use client";

import { useTranslations } from "next-intl";
import { useId, type RefObject } from "react";
import { Button } from "@/components/ui/button/Button";
import { useChartLabels } from "./useChartLabels";
import type { ChartDataset, ChartRecord } from "@/lib/charts/chartTypes";
import styles from "./charts.module.css";

// What a selected bar or point stands for. The record ids come from the
// calculation, so the table lists exactly the records the mark was built from.
export type RecordSelection = {
	key: string;
	label: string;
	count: number;
	recordIds: string[];
	usable: { count: number; fieldLabel: string } | null;
};

type Props = {
	dataset: ChartDataset;
	selection: RecordSelection;
	recordsById: ReadonlyMap<string, ChartRecord>;
	headingRef: RefObject<HTMLHeadingElement | null>;
	onClose: () => void;
};

export default function ChartRecords( { dataset, selection, recordsById, headingRef, onClose }: Props ) {
	const t         = useTranslations( "charts" );
	const labels    = useChartLabels( [ dataset ] );
	const headingId = useId();
	const fields    = dataset.fields;
	const rows      = selection.recordIds.flatMap( ( id ) => {
		const record = recordsById.get( id );
		return record ? [ record ] : [];
	} );

	return (
		<section className={ styles.records } aria-labelledby={ headingId } data-chart-records>
			<div className={ styles.recordsHeader }>
				<h3 id={ headingId } ref={ headingRef } tabIndex={ -1 }>
					{ t( "recordsHeading", { label: selection.label, count: selection.count } ) }
				</h3>
				<Button type="button" onClick={ onClose }>
					{ t( "closeRecords" ) }
				</Button>
			</div>
			{ selection.usable && selection.count > 0 && (
				<p className={ styles.recordsNote }>
					{ t( "usableCount", {
						usable: selection.usable.count,
						count: selection.count,
						field: selection.usable.fieldLabel,
					} ) }
				</p>
			) }
			{ rows.length === 0 ? (
				<p className={ styles.message }>{ t( "noRecords" ) }</p>
			) : (
				<div className={ styles.recordsScroll }>
					<table aria-label={ t( "recordsTable", { label: selection.label } ) }>
						<thead>
							<tr>
								{ fields.map( ( field ) => (
									<th key={ field.id } scope="col">
										{ field.label }
									</th>
								) ) }
							</tr>
						</thead>
						<tbody>
							{ rows.map( ( record ) => (
								<tr key={ record.id }>
									{ fields.map( ( field ) => {
										const text = labels.formatField(
											dataset.id,
											field.id,
											record.values[ field.id ]
										);
										return (
											<td
												key         ={ field.id }
												data-numeric={ field.type === "number" || undefined }
											>
												{ text ?? (
													<>
														<span aria-hidden="true">—</span>
														<span className={ styles.visuallyHidden }>
															{ t( "missing" ) }
														</span>
													</>
												) }
											</td>
										);
									} ) }
								</tr>
							) ) }
						</tbody>
					</table>
				</div>
			) }
		</section>
	);
}
