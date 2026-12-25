// Aligns the "=" of neighbouring lines to the furthest one. A blank line starts a new group.
// Covers declarations, assignments, type aliases, class fields and JSX attributes.

const ASSIGNMENT_OPERATORS = new Set( [
	"=",
	"+=",
	"-=",
	"*=",
	"/=",
	"%=",
	"**=",
	"<<=",
	">>=",
	">>>=",
	"&=",
	"|=",
	"^=",
	"&&=",
	"||=",
	"??=",
] );

// For each statement type, the node just left of its "=", when it has one.
const leftSides = {
	VariableDeclaration: ( node ) => node.declarations[ 0 ].init && node.declarations[ 0 ].id,
	TSTypeAliasDeclaration: ( node ) => node.typeParameters ?? node.id,
	ExpressionStatement: ( { expression } ) => expression.type === "AssignmentExpression" && expression.left,
	PropertyDefinition: ( node ) => node.value && node.key,
};

function assignmentParts( statement ) {
	const node = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
	const left = leftSides[ node?.type ]?.( node );
	return left ? { start: statement, left } : null;
}

function attributeParts( attribute ) {
	return attribute.type === "JSXAttribute" && attribute.value
		? { start: attribute, left: attribute.name }
		: null;
}

// Only a line that starts the statement and holds everything up to its "=" can be aligned.
function toMember( sourceCode, { start, left } ) {
	const operator         = sourceCode.getTokenAfter(
		left,
		( token ) => token.type === "Punctuator" && ASSIGNMENT_OPERATORS.has( token.value )
	);
	// The operator must belong to this statement, never to code after it.
	if ( !operator || operator.range[ 1 ] > start.range[ 1 ] ) {
		return null;
	}
	const before           = sourceCode.getTokenBefore( operator );
	const { line, column } = start.loc.start;
	const startsLine       = sourceCode.lines[ line - 1 ].slice( 0, column ).trim() === "";
	const isOneLine        = before.loc.end.line === line && operator.loc.start.line === line;
	if ( !startsLine || !isOneLine || sourceCode.commentsExistBetween( before, operator ) ) {
		return null;
	}
	return { line, before, operator, width: before.loc.end.column, extra: operator.value.length - 1 };
}

function groupBySection( sourceCode, members ) {
	const groups = [];
	for ( const member of members ) {
		const group   = groups.at( -1 );
		const between = group ? sourceCode.lines.slice( group.at( -1 ).line, member.line - 1 ) : [];
		if ( group && between.every( ( line ) => line.trim() !== "" ) ) {
			group.push( member );
		} else {
			groups.push( [ member ] );
		}
	}
	return groups;
}

function reportGroup( context, group, gap ) {
	const target = Math.max( ...group.map( ( member ) => member.width + member.extra + gap ) );
	for ( const { before, operator, width, extra } of group ) {
		const range  = [ before.range[ 1 ], operator.range[ 0 ] ];
		const spaces = " ".repeat( target - extra - width );
		if ( context.sourceCode.text.slice( ...range ) !== spaces ) {
			context.report( {
				loc: operator.loc,
				messageId: "misaligned",
				fix: ( fixer ) => fixer.replaceTextRange( range, spaces ),
			} );
		}
	}
}

export const alignEquals = {
	meta: {
		type: "layout",
		fixable: "whitespace",
		schema: [],
		messages: { misaligned: 'Align this "=" with the others in its section.' },
	},
	create( context ) {
		const { sourceCode } = context;
		const check          = ( parts, gap ) => {
			const members = parts.flatMap( ( part ) => ( part && toMember( sourceCode, part ) ) || [] );
			for ( const group of groupBySection( sourceCode, members ) ) {
				reportGroup( context, group, gap );
			}
		};
		const checkBody      = ( statements ) => check( statements.map( assignmentParts ), 1 );

		return {
			"Program, BlockStatement, StaticBlock, TSModuleBlock, ClassBody": ( node ) => checkBody( node.body ),
			SwitchCase: ( node ) => checkBody( node.consequent ),
			// JSX keeps no space around the longest name's "=".
			JSXOpeningElement: ( node ) => check( node.attributes.map( attributeParts ), 0 ),
		};
	},
};
