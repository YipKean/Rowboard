import { fileStoreRoute } from "@/server/fileStoreRoute";
import { MAX_REVIEW_STORE_BYTES, reviewStore } from "@/server/reviewStore";

const route = fileStoreRoute( reviewStore, {
	key: "review",
	label: "Review data",
	maxBytes: MAX_REVIEW_STORE_BYTES,
} );

export const GET = route.GET;
export const PUT = route.PUT;
