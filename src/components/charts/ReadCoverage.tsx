import { useZone } from "@/lib/dashboard/useTimeZone";
import { formatTimestamp } from "@/lib/i18n/format";
import { useTranslations } from "next-intl";
import type { Coverage } from "@/lib/dashboard/coverage";

const shortDay = new Intl.DateTimeFormat( "en-GB", { day: "numeric", month: "short", timeZone: "UTC" } );
export default function ReadCoverage( { coverage }: { coverage: Coverage } ) {
	const t = useTranslations( "charts" );
	function extentLabel() {
		if ( !coverage.oldest ) {
			return null;
		}
		const day = shortDay.format( new Date( coverage.oldest ) );
		return coverage.oldestFieldLabel
			? t( "backToField", { day, field: coverage.oldestFieldLabel } )
			: t( "backTo", { day } );
	}
	return (
		<>
			{ t( "loaded", { count: coverage.loaded } ) }
			{ extentLabel() }
			{ coverage.notReached && t( "notReached" ) }
		</>
	);
}

export function ChartCoverage( { coverage, savedAt }: { coverage: Coverage; savedAt?: string } ) {
	const { zone } = useZone();
	const t        = useTranslations( "charts" );
	const chart    = useTranslations( "dashboard.chart" );
	return (
		<strong data-chart-partial>
			{ savedAt ? chart( "saved", { time: formatTimestamp( savedAt, zone ) } ) : t( "partialNote" ) } ·{ " " }
			<ReadCoverage coverage={ coverage } />
		</strong>
	);
}
