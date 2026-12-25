import { useTranslations } from "next-intl";
import type { DatasetRecord } from "@/lib/datasets/contracts";
import { demoSchema } from "@/features/demo/demoProvider";
import styles from "./prototype.module.css";

export default function RecordDetails( {
	record,
	showTitle = true,
}: {
	record: DatasetRecord;
	showTitle?: boolean;
} ) {
	const t = useTranslations( "prototypes.dailyReview" );
	return (
		<div className={ styles.detailContent }>
			{ showTitle && <h4>{ String( record.name ) }</h4> }
			<p>{ String( record.notes ?? "" ) }</p>
			<dl>
				{ Object.entries( record )
					.filter( ( [ field ] ) => field !== "name" && field !== "notes" )
					.map( ( [ field, value ] ) => (
						<div key={ field }>
							<dt>
								{ field === "updatedAt"
									? t( "updated" )
									: ( demoSchema.fields.find( ( item ) => item.id === field )?.label ?? field ) }
							</dt>
							<dd>
								{ value === null || value === undefined
									? "—"
									: field === "updatedAt"
										? String( value ).replace( "T", " " ).replace( ".000Z", "" )
										: typeof value === "object"
											? JSON.stringify( value, null, 2 )
											: String( value ) }
							</dd>
						</div>
					) ) }
			</dl>
		</div>
	);
}
