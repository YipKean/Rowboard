import { MAX_FORMAT_BYTES } from "@/lib/messageFormats/document";
import { documentRoute } from "@/server/documentRoute";
import { messageFormatStore } from "@/server/messageFormatStore";

const route = documentRoute( messageFormatStore, {
	key: "formats",
	label: "Message formats",
	maxBytes: MAX_FORMAT_BYTES,
} );

export const GET = route.GET;
export const PUT = route.PUT;
