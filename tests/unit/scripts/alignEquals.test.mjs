import { describe, it } from "node:test";
import { RuleTester } from "eslint";
import { alignEquals } from "../../../scripts/alignEquals.mjs";

RuleTester.describe = describe;
RuleTester.it       = it;

const tester = new RuleTester( { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } } );

tester.run( "align-equals", alignEquals, {
	valid: [
		"const a    = 1;\nconst long = 2;",
		// A blank line starts a new section.
		"const a = 1;\n\nconst long = 2;",
		"<Row\n\tid    ={ id }\n\trecord={ record }\n\topen\n/>;",
		// Attributes sharing a line are left alone.
		"<Row id={ id } record={ record } />;",
		// A "=" that is not on the statement's first line takes no part.
		"const {\n\ta,\n} = source;\nconst b = 2;",
		// A shift assignment with no "=" after it in the file.
		"bits >>= 1;",
	],
	invalid: [
		{ code: "const a = 1;\nconst long = 2;", output: "const a    = 1;\nconst long = 2;", errors: 1 },
		{
			// Compound operators line up on the "=", and other lines do not end a section.
			code: "let a = 1;\nrun();\ntotal += a;\n\nlet b    = 2;",
			output: "let a  = 1;\nrun();\ntotal += a;\n\nlet b = 2;",
			errors: 2,
		},
		{
			// Shift assignments align on their own "=", not on a later statement's.
			code: "let a = 1;\nbits >>>= 1; a = 2;",
			output: "let a   = 1;\nbits >>>= 1; a = 2;",
			errors: 1,
		},
		{
			code: "<Row\n\tid={ id }\n\trecord={ record }\n/>;",
			output: "<Row\n\tid    ={ id }\n\trecord={ record }\n/>;",
			errors: 1,
		},
	],
} );
