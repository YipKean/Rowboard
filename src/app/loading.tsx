import { getTranslations } from "next-intl/server";

export default async function Loading() {
	const t = await getTranslations( "common.application" );
	return (
		<main>
			<p role="status">{ t( "loading" ) }</p>
		</main>
	);
}
