import "server-only";
import type { RulePack } from "./contract";
import { mae } from "./mae";
import { ryt } from "./ryt";
import { tng } from "./tng";

/** Every pack, by the name NOTIFICATION_RULES uses for it. Add a new one here. */
export const RULE_PACKS: Record<string, RulePack> = { mae, ryt, tng };
