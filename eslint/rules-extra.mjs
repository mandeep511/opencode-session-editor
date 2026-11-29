/**
 * Additional guard rails. Kept in a second module so the first plugin stays
 * readable; both are assembled in eslint/plugin.mjs.
 */

const RENDER_ONLY_HELP =
  "Render must depend only on props and state. Generate ids when the item is created, pass timestamps in, and load data in the store action that opens the screen. If this is inside an event handler, the rule should not have fired; check that you are not calling it during render.";

/** @type {import("eslint").Rule.RuleModule} */
export const noRenderTimeWork = {
  meta: {
    type: "problem",
    docs: {
      description: "Reject IO, clocks, random ids and DOM queries in a component's render body.",
      url: "docs/PATTERNS.md#render-purity",
    },
    schema: [],
    messages: {
      banned:
        "{{what}} during render is non-deterministic or starts work outside an event/action. " + RENDER_ONLY_HELP,
    },
  },
  create(context) {
    const components = new Set();
    const markComponent = (node) => {
      const name = node.id?.name ?? node.parent?.id?.name;
      if (typeof name === "string" && /^[A-Z]/.test(name)) components.add(node);
    };
    return {
      FunctionDeclaration(node) { markComponent(node); },
      FunctionExpression(node) { markComponent(node); },
      ArrowFunctionExpression(node) { markComponent(node); },
      CallExpression(node) {
        const call = describeCall(node);
        if (!call) return;
        reportInComponent(node, call);
      },
      NewExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "Date" && node.arguments.length === 0) {
          reportInComponent(node, "new Date()");
        }
      },
    };

    function reportInComponent(node, what) {
      let cursor = node.parent;
      while (cursor) {
        if (
          cursor.type === "ArrowFunctionExpression" ||
          cursor.type === "FunctionExpression" ||
          cursor.type === "FunctionDeclaration"
        ) {
          if (components.has(cursor)) {
            context.report({ node, messageId: "banned", data: { what } });
          }
          return;
        }
        cursor = cursor.parent;
      }
    }

    function describeCall(node) {
      const callee = node.callee;
      if (callee.type === "Identifier") {
        if (callee.name === "fetch" || callee.name === "api") return `${callee.name}()`;
        return null;
      }
      if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return null;
      const property = callee.property.name;
      const object = callee.object;
      if (object.type === "Identifier") {
        if (object.name === "Date" && property === "now") return "Date.now()";
        if (object.name === "Math" && property === "random") return "Math.random()";
        if (object.name === "performance" && property === "now") return "performance.now()";
        if (object.name === "document" && (property === "querySelector" || property === "getElementById")) {
          return `document.${property}()`;
        }
        if (object.name === "crypto" && property === "randomUUID") return "crypto.randomUUID()";
      }
      return null;
    }
  },
};

const SAFE_SQL_IDENTIFIERS = new Set([
  "placeholders",
  "columns",
  "assignments",
  "fields",
  "values",
  "where",
  "partColumns",
  "order",
]);
const SAFE_SQL_CALLS = new Set(["selectColumns", "quoteIdent", "JSON.stringify"]);

/** @type {import("eslint").Rule.RuleModule} */
export const sqlTemplateGuard = {
  meta: {
    type: "problem",
    docs: {
      description: "Only allow identifiers and whitelisted fragments to be interpolated into SQL.",
      url: "docs/PATTERNS.md#server-data-access",
    },
    schema: [],
    messages: {
      unsafe:
        "Interpolating {{expression}} into a SQL string can change the statement shape. Use quoteIdent/selectColumns for identifiers, `?` placeholders for values, or a SQL fragment built only from constants and a whitelist. Values must never be interpolated.",
    },
  },
  create(context) {
    const safeExpression = (expression) => {
      if (expression.type === "Identifier") return SAFE_SQL_IDENTIFIERS.has(expression.name);
      if (expression.type === "CallExpression") {
        const callee = expression.callee;
        if (callee.type === "Identifier") return SAFE_SQL_CALLS.has(callee.name);
        if (callee.type === "MemberExpression" && callee.object.type === "Identifier" && callee.property.type === "Identifier") {
          return SAFE_SQL_CALLS.has(`${callee.object.name}.${callee.property.name}`);
        }
      }
      if (expression.type === "ConditionalExpression") {
        return safeExpression(expression.consequent) && safeExpression(expression.alternate);
      }
      if (expression.type === "LogicalExpression") {
        return safeExpression(expression.left) && safeExpression(expression.right);
      }
      return false;
    };
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return;
        if (callee.property.name !== "prepare" && callee.property.name !== "exec") return;
        const sql = node.arguments[0];
        if (!sql || sql.type !== "TemplateLiteral") return;
        for (const expression of sql.expressions) {
          if (safeExpression(expression)) continue;
          context.report({
            node: expression,
            messageId: "unsafe",
            data: { expression: context.sourceCode.getText(expression) },
          });
        }
      },
    };
  },
};
