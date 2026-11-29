/**
 * Recast's guard rails.
 *
 * These rules encode decisions that are easy to state and expensive to relearn:
 * effects are not a general-purpose synchronization mechanism, index keys corrupt
 * component state, a fresh object in a dependency array makes memoization a lie,
 * and a linear lookup inside a render loop turns a list into O(n²).
 *
 * Every rule is deliberately narrow enough to have a concrete fix in its message.
 * The fix is the point: a warning that only says "don't" teaches an agent nothing.
 */

import { noRenderTimeWork, sqlTemplateGuard } from "./rules-extra.mjs";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"]);
const EFFECTS_DOC = "docs/PATTERNS.md#effects";

/** @type {import("eslint").Rule.RuleModule} */
const noEffect = {
  meta: {
    type: "problem",
    docs: {
      description: "Ban useEffect and friends; require an event, a selector, or a callback ref instead.",
      url: EFFECTS_DOC,
    },
    schema: [],
    messages: {
      banned:
        "{{name}} is banned here. An effect turns a cause into a second render, and that is where stale closures, double fetches and render cascades come from. Prefer: (1) derive the value during render or with useMemo; (2) run the side effect in the event handler that caused it; (3) use a callback ref or autoFocus for DOM focus/measurement; (4) use useSyncExternalStore with a selector for external state; (5) load data in the action that opens the screen. If an effect is truly the only correct tool, put `// effect-allowed: <specific reason>` on the line above and explain why the alternatives cannot work.",
    },
  },
  create(context) {
    const localNames = new Map();
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "react") return;
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") continue;
          const imported = specifier.imported.type === "Identifier" ? specifier.imported.name : null;
          if (imported && EFFECT_HOOKS.has(imported)) localNames.set(specifier.local.name, imported);
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        let name = null;
        if (callee.type === "Identifier") {
          name = localNames.get(callee.name) ?? (EFFECT_HOOKS.has(callee.name) ? callee.name : null);
        } else if (
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          callee.object.name === "React" &&
          callee.property.type === "Identifier" &&
          EFFECT_HOOKS.has(callee.property.name)
        ) {
          name = callee.property.name;
        }
        if (!name) return;
        const comments = context.sourceCode.getCommentsBefore(node);
        if (comments.some((comment) => /effect-allowed\s*:/.test(comment.value))) return;
        context.report({ node, messageId: "banned", data: { name } });
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noIndexKey = {
  meta: {
    type: "problem",
    docs: {
      description: "Require stable list keys instead of array indexes.",
      url: "docs/PATTERNS.md#keys",
    },
    schema: [],
    messages: {
      banned:
        "key={{expression}} is an array index. React reuses the wrong element state when the list reorders, so an edit can appear on the wrong message. Use a stable id from the data (message.id, commit.id, field.key). If the data has no id, create one when the item enters the list.",
    },
  },
  create(context) {
    const unstable = /^(?:i|idx|index|position|pos)$/i;
    const isUnstable = (expression) => {
      if (!expression) return false;
      if (expression.type === "Identifier") return unstable.test(expression.name);
      if (expression.type === "MemberExpression" && expression.property.type === "Identifier") {
        return unstable.test(expression.property.name);
      }
      if (expression.type === "TemplateLiteral") {
        return expression.expressions.some((entry) => entry.type === "Identifier" && unstable.test(entry.name));
      }
      if (expression.type === "BinaryExpression") {
        return [expression.left, expression.right].some(
          (side) => side.type === "Identifier" && unstable.test(side.name),
        );
      }
      return false;
    };
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "key") return;
        if (node.value?.type !== "JSXExpressionContainer") return;
        const expression = node.value.expression;
        if (!isUnstable(expression)) return;
        context.report({
          node,
          messageId: "banned",
          data: { expression: context.sourceCode.getText(expression) },
        });
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noInlineMemoDeps = {
  meta: {
    type: "problem",
    docs: {
      description: "Reject object, array and function literals in hook dependency arrays.",
      url: "docs/PATTERNS.md#memoization",
    },
    schema: [],
    messages: {
      unstable:
        "This dependency is a new {{kind}} on every render, so the memo recomputes every render and the hook is pure overhead. Depend on primitives, or hoist the value to module scope. If the value is genuinely derived, useMemo it first and depend on that result.",
    },
  },
  create(context) {
    const hooks = new Set(["useMemo", "useCallback", "useEffect", "useLayoutEffect", "useInsertionEffect"]);
    const names = new Set();
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "react") return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier" && hooks.has(specifier.imported.name)) {
            names.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        if (node.callee.type !== "Identifier" || !(names.has(node.callee.name) || hooks.has(node.callee.name))) return;
        const deps = node.arguments[1];
        if (deps?.type !== "ArrayExpression") return;
        for (const element of deps.elements) {
          if (!element) continue;
          const kind =
            element.type === "ObjectExpression" ? "object"
              : element.type === "ArrayExpression" ? "array"
                : element.type === "ArrowFunctionExpression" || element.type === "FunctionExpression" ? "function"
                  : null;
          if (!kind) continue;
          context.report({ node: element, messageId: "unstable", data: { kind } });
        }
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noJsonDeepClone = {
  meta: {
    type: "problem",
    docs: {
      description: "Ban JSON.parse(JSON.stringify(x)) as a deep clone.",
      url: "docs/PATTERNS.md#copying",
    },
    schema: [],
    messages: {
      banned:
        "JSON.parse(JSON.stringify(x)) silently drops undefined, Date, Map and Set, and it serialises the whole value even when one field changed. Copy the one branch you are changing (…record, …field) or use structuredClone for a single detached value.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== "MemberExpression" ||
          callee.object.type !== "Identifier" ||
          callee.object.name !== "JSON" ||
          callee.property.type !== "Identifier" ||
          callee.property.name !== "parse"
        ) {
          return;
        }
        const argument = node.arguments[0];
        if (
          argument?.type === "CallExpression" &&
          argument.callee.type === "MemberExpression" &&
          argument.callee.object.type === "Identifier" &&
          argument.callee.object.name === "JSON" &&
          argument.callee.property.type === "Identifier" &&
          argument.callee.property.name === "stringify"
        ) {
          context.report({ node, messageId: "banned" });
        }
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noLinearLookupInLoop = {
  meta: {
    type: "problem",
    docs: {
      description: "Warn about linear membership tests inside a map/forEach loop.",
      url: "docs/PATTERNS.md#membership",
    },
    schema: [],
    messages: {
      quadratic:
        "{{method}} inside {{loop}} is a linear scan per item, so the loop is O(n²) and gets slower with every message. Build a Set or Map once before the loop (`const deleted = new Set(ids)`, `const byId = new Map(rows.map(r => [r.id, r]))`) and use has/get inside.",
    },
  },
  create(context) {
    const loops = new Set(["map", "forEach", "flatMap", "reduce"]);
    const lookups = new Set(["includes", "indexOf", "find", "findIndex", "filter", "some"]);
    const isLoopCallback = (node) => {
      const call = node.parent;
      if (call?.type !== "CallExpression") return null;
      const callee = call.callee;
      if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return null;
      if (!loops.has(callee.property.name)) return null;
      if (!call.arguments.includes(node)) return null;
      return callee.property.name;
    };
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return;
        if (!lookups.has(callee.property.name)) return;
        let cursor = node.parent;
        while (cursor) {
          if (
            cursor.type === "ArrowFunctionExpression" ||
            cursor.type === "FunctionExpression" ||
            cursor.type === "FunctionDeclaration"
          ) {
            const loop = isLoopCallback(cursor);
            if (loop) {
              context.report({
                node: callee.property,
                messageId: "quadratic",
                data: { method: callee.property.name, loop },
              });
            }
            return;
          }
          cursor = cursor.parent;
        }
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noInlineProviderValue = {
  meta: {
    type: "problem",
    docs: {
      description: "Reject a fresh object/array as a React context provider value.",
      url: "docs/PATTERNS.md#context",
    },
    schema: [],
    messages: {
      banned:
        "A new object on every render makes every context consumer re-render even when nothing it reads changed. Split state and actions into separate contexts, memoise the value, or use an external store where each component selects only its slice.",
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "value") return;
        const opening = node.parent;
        if (opening?.type !== "JSXOpeningElement") return;
        const name = opening.name;
        const endsWithProvider =
          name.type === "JSXMemberExpression"
            ? name.property.type === "JSXIdentifier" && name.property.name === "Provider"
            : name.type === "JSXIdentifier" && name.name.endsWith("Provider");
        if (!endsWithProvider) return;
        if (node.value?.type !== "JSXExpressionContainer") return;
        const expression = node.value.expression;
        if (!["ObjectExpression", "ArrayExpression", "NewExpression", "CallExpression"].includes(expression.type)) return;
        context.report({ node, messageId: "banned" });
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noWholeStoreSubscription = {
  meta: {
    type: "problem",
    docs: {
      description: "Require slice selection instead of subscribing to the whole app state.",
      url: "docs/PATTERNS.md#selectors",
    },
    schema: [],
    messages: {
      banned:
        "useStore() subscribes this component to every field of the app state, so a keystroke in the title re-renders every message. Use useAppState(selector) for the slice this component reads and useActions() for stable commands.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "useStore") {
          context.report({ node, messageId: "banned" });
        }
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const noBlockingRenderIo = {
  meta: {
    type: "problem",
    docs: {
      description: "Reject synchronous storage or layout reads during a component's render.",
      url: "docs/PATTERNS.md#render-purity",
    },
    schema: [],
    messages: {
      banned:
        "{{what}} during render blocks the first paint and makes render impure. Read it once when the store or module is created (initialState), or move it into the event handler that needs it. Render should depend only on props and state.",
    },
  },
  create(context) {
    const componentNames = new Set();
    return {
      FunctionDeclaration(node) {
        if (node.id && /^[A-Z]/.test(node.id.name)) componentNames.add(node);
      },
      VariableDeclarator(node) {
        if (
          node.id.type === "Identifier" &&
          /^[A-Z]/.test(node.id.name) &&
          (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")
        ) {
          componentNames.add(node.init);
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        const isStorage =
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          (callee.object.name === "localStorage" || callee.object.name === "sessionStorage");
        if (!isStorage) return;
        let cursor = node.parent;
        while (cursor) {
          if (cursor.type === "ArrowFunctionExpression" || cursor.type === "FunctionExpression" || cursor.type === "FunctionDeclaration") {
            if (componentNames.has(cursor)) {
              context.report({ node, messageId: "banned", data: { what: context.sourceCode.getText(callee) } });
            }
            return;
          }
          cursor = cursor.parent;
        }
      },
    };
  },
};

export default {
  meta: { name: "eslint-plugin-recast", version: "1.0.0" },
  rules: {
    "no-effect": noEffect,
    "no-index-key": noIndexKey,
    "no-inline-memo-deps": noInlineMemoDeps,
    "no-json-deep-clone": noJsonDeepClone,
    "no-linear-lookup-in-loop": noLinearLookupInLoop,
    "no-inline-provider-value": noInlineProviderValue,
    "no-whole-store-subscription": noWholeStoreSubscription,
    "no-blocking-render-io": noBlockingRenderIo,
    "no-render-time-work": noRenderTimeWork,
    "sql-template-guard": sqlTemplateGuard,
  },
};
