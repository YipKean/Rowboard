import { documentRoute } from "@/server/documentRoute";
import { MAX_REVIEW_STORE_BYTES, reviewStore } from "@/server/reviewStore";

const route = documentRoute( reviewStore, {
	key: "review",
	label: "Review data",
	maxBytes: MAX_REVIEW_STORE_BYTES,
} );

export const GET = route.GET;
export const PUT = route.PUT;
