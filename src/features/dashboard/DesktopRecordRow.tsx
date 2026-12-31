import { useZone } from "@/lib/dashboard/useTimeZone";
import type { ReactNode } from "react";
import type { DatasetField, DatasetRecord } from "@/lib/datasets/contracts";
import type { DashboardTableConfig } from "@/lib/dashboard/contracts";
import type { ReviewField } from "./review/model/reviewState";
import { tableValueFrom } from "./model/tableRecords";
import styles from "./dashboard.module.css";

export default function DesktopRecordRow( {
	id,
	record,
	fields,
	primaryField,
	reviewFields,
	renderReviewValue,
	supportsDetails,
	detailsButton,
	inlineDetails,
}: {
	id: string;
	record: DatasetRecord;
	fields: { field: DatasetField; setting: DashboardTableConfig["fields"][number] }[];
	primaryField?: DatasetField;
	reviewFields: ReviewField[];
	renderReviewValue: ( field: ReviewField ) => ReactNode;
	supportsDetails: boolean;
	detailsButton: ReactNode;
	inlineDetails?: { id: string; columns: number; content: ReactNode };
} ) {
	const { zone } = useZone();
	return (
		<>
			<tr data-record-id={ id }>
				{ fields.map( ( { field, setting } ) => {
					const value = tableValueFrom( record, field, setting, zone );
					return (
						<td key={ field.id } style={ { width: setting.width + "px" } }>
							<span
								className   ={ styles.cellValue }
								data-primary={ field === primaryField }
								title       ={ value }
							>
								{ value }
							</span>
						</td>
					);
				} ) }
				{ reviewFields.map( ( field ) => (
					<td key={ field.id } style={ { width: "220px" } }>
						{ renderReviewValue( field ) }
					</td>
				) ) }
				{ supportsDetails && <td className={ styles.detailsColumn }>{ detailsButton }</td> }
			</tr>
			{ inlineDetails && (
				<tr>
					<td colSpan={ inlineDetails.columns } id={ inlineDetails.id } className={ styles.detailCell }>
						{ inlineDetails.content }
					</td>
				</tr>
			) }
		</>
	);
}
