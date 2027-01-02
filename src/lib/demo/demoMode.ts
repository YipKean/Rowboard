import "server-only";

/**
 * Whether this server is a public demo. This is the only place that reads the setting, and it stays on the
 * server: anything that shows more on a demo asks here. Only the word "true" turns it on.
 */
export function isDemoServer() {
	return process.env.DEMO?.trim() === "true";
}
