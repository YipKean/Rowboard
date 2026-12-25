import { VIEW_FORMAT_HEADER } from "@/lib/dashboard/viewFormat";
import { fileStoreRoute } from "@/server/fileStoreRoute";
import { MAX_VIEW_STORE_BYTES, viewStore } from "@/server/viewStore";

const route = fileStoreRoute( viewStore, {
	key: "config",
	label: "Saved views",
	maxBytes: MAX_VIEW_STORE_BYTES,
	formatHeader: VIEW_FORMAT_HEADER,
} );

export const GET = route.GET;
export const PUT = route.PUT;
