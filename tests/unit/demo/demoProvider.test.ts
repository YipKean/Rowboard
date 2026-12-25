import { test } from "node:test";
import { assertPagedSession } from "../../support/sessionConformance";
import { createDemoSession, demoSchema } from "@/features/demo/demoProvider";

test( "the demo provider conforms to the paged dataset session contract", () =>
	assertPagedSession( { ...demoSchema, id: "demo" }, createDemoSession ) );
