"use client";
import { useZone } from "@/lib/dashboard/useTimeZone";
import { useTranslations } from "next-intl";
import { Modal } from "@/components/ui/dialog/Modal";
import type { DatasetField, DatasetRecord } from "@/lib/datasets/contracts";
import type { DashboardTableConfig } from "@/lib/dashboard/contracts";
import { tableValueFrom } from "./model/tableRecords";
import styles from "./dashboard.module.css";

export default function RecordDetailsDialog( {
	dialogId,
	title,
	record,
	fields,
	tableFields,
	loading,
	error,
	opener,
	onClose,
}: {
	dialogId: string;
	title: string;
	record: DatasetRecord | null;
	fields: DatasetField[];
	tableFields: DashboardTableConfig["fields"];
	loading: boolean;
	error: string;
	opener: HTMLElement | null;
	onClose: () => void;
} ) {
	const { zone } = useZone();
	const t        = useTranslations( "dashboard.recordDetails" );
	return (
		<Modal
			title    ={ t( "title", { record: title } ) }
			opener   ={ opener }
			onClose  ={ onClose }
			className={ styles.sourceDetailsDialog }
			id       ={ dialogId }
		>
			{ loading && <p role="status">{ t( "loading" ) }</p> }
			{ error && (
				<p className={ styles.tableError } role="alert">
					{ error }
				</p>
			) }
			{ record && (
				<dl className={ styles.sourceDetailsGrid }>
					{ fields.map( ( field ) => {
						const setting = tableFields.find( ( item ) => item.fieldId === field.id );
						return (
							<div key={ field.id }>
								<dt>{ field.label }</dt>
								<dd>{ tableValueFrom( record, field, setting, zone ) }</dd>
							</div>
						);
					} ) }
				</dl>
			) }
		</Modal>
	);
}
