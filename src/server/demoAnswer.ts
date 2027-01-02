import "server-only";
import { isDemoServer } from "@/lib/demo/demoMode";

/** What an answer to somebody without an account adds on a demo. Empty everywhere else. */
export function demoAnswer(): { demo?: true } {
	return isDemoServer() ? { demo: true } : {};
}
