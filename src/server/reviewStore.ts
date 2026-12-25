import "server-only";
import { parseReviewDocument } from "@/lib/review/state";
import { createDocumentStore } from "./documentStore";

// Annotations for several 1,000-record snapshots fit; the browser's own copy is capped near 5 MB anyway.
export const MAX_REVIEW_STORE_BYTES = 5_000_000;

function _serialize( raw: unknown ) {
	try {
		parseReviewDocument( raw );
	} catch {
		return "";
	}
	return JSON.stringify( raw );
}

export const reviewStore = createDocumentStore( "review", _serialize );
