import "server-only";
import { parseFormatDocument } from "@/lib/messageFormats/document";
import { createDocumentStore } from "./documentStore";

function _serialize( raw: unknown ) {
	const document = parseFormatDocument( raw );
	return document ? JSON.stringify( document ) : "";
}

// Formats this server cannot read come from a newer build, so an older one leaves them as they are.
function _replaceable( current: unknown ) {
	return parseFormatDocument( current ) !== null;
}

export const messageFormatStore = createDocumentStore( "message-formats", _serialize, _replaceable );
