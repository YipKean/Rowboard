import { addAccount } from "./accounts";
import { preparePostgresReview } from "./postgresReview";
import { serverViewsDir } from "./serverViews";

// The 3102 server needs a session; one account per role exists before any spec runs.
export default async function globalSetup() {
	await addAccount( serverViewsDir, "owner" );
	await addAccount( serverViewsDir, "editor" );
	await addAccount( serverViewsDir, "viewer" );
	return preparePostgresReview();
}
