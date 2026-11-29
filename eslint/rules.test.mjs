import test from "node:test";
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import recast from "./plugin.mjs";

// RuleTester expects a BDD-style describe/it. Wire it to node:test so rule
// behaviour is part of `npm test` instead of a separate, easy-to-forget suite.
RuleTester.describe = (_name, fn) => fn();
RuleTester.it = (name, fn) => test(name, fn);
RuleTester.itOnly = (name, fn) => test(name, fn);

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      ecmaFeatures: { jsx: true },
    },
  },
});

ruleTester.run("no-effect", recast.rules["no-effect"], {
  valid: [
    { code: "const value = useMemo(() => compute(a, b), [a, b]);" },
    {
      code: `
        // effect-allowed: subscription to a third-party canvas that has no event API
        useEffect(() => subscribe(canvas), [canvas]);
      `,
    },
    { code: "onClick = () => { void save(); };" },
  ],
  invalid: [
    {
      code: "useEffect(() => { setValue(display); }, [display]);",
      errors: [{ messageId: "banned" }],
    },
    {
      code: "React.useLayoutEffect(() => measure());",
      errors: [{ messageId: "banned" }],
    },
  ],
});

ruleTester.run("no-index-key", recast.rules["no-index-key"], {
  valid: [
    { code: "<Row key={message.id} />" },
    { code: "<Row key={`field-${field.key}`} />" },
  ],
  invalid: [
    { code: "<Row key={index} />", errors: [{ messageId: "banned" }] },
    { code: "<Row key={`row-${i}`} />", errors: [{ messageId: "banned" }] },
    { code: "<Row key={item.index} />", errors: [{ messageId: "banned" }] },
  ],
});

ruleTester.run("no-inline-memo-deps", recast.rules["no-inline-memo-deps"], {
  valid: [
    { code: "const x = useMemo(() => a + b, [a, b]);" },
    { code: "const x = useCallback(() => run(id), [id, run]);" },
  ],
  invalid: [
    {
      code: "const x = useMemo(() => format(options), [{ deep: true }]);",
      errors: [{ messageId: "unstable" }],
    },
    {
      code: "const x = useCallback(() => run(), [() => {}]);",
      errors: [{ messageId: "unstable" }],
    },
  ],
});

ruleTester.run("no-json-deep-clone", recast.rules["no-json-deep-clone"], {
  valid: [{ code: "const copy = { ...edits, session: { ...edits.session } };" }],
  invalid: [
    {
      code: "const copy = JSON.parse(JSON.stringify(edits));",
      errors: [{ messageId: "banned" }],
    },
  ],
});

ruleTester.run("no-linear-lookup-in-loop", recast.rules["no-linear-lookup-in-loop"], {
  valid: [
    { code: "const set = new Set(ids); rows.map((row) => set.has(row.id));" },
    { code: "rows.map((row) => row.id);" },
  ],
  invalid: [
    {
      code: "rows.map((row) => ids.includes(row.id));",
      errors: [{ messageId: "quadratic" }],
    },
    {
      code: "rows.forEach((row) => all.find((entry) => entry.id === row.id));",
      errors: [{ messageId: "quadratic" }],
    },
  ],
});

ruleTester.run("no-inline-provider-value", recast.rules["no-inline-provider-value"], {
  valid: [{ code: "<StoreContext.Provider value={stable}> <App /> </StoreContext.Provider>" }],
  invalid: [
    {
      code: "<StoreContext.Provider value={{ state, actions }}> <App /> </StoreContext.Provider>",
      errors: [{ messageId: "banned" }],
    },
  ],
});

ruleTester.run("no-whole-store-subscription", recast.rules["no-whole-store-subscription"], {
  valid: [{ code: "const messages = useAppState((state) => state.messages);" }],
  invalid: [
    {
      code: "const { state, actions } = useStore();",
      errors: [{ messageId: "banned" }],
    },
  ],
});

ruleTester.run("no-blocking-render-io", recast.rules["no-blocking-render-io"], {
  valid: [
    { code: "function Panel() { const [value] = useState(() => readSaved()); return null; }" },
    { code: "function Panel() { return <button onClick={() => localStorage.setItem('x', '1')} />; }" },
  ],
  invalid: [
    {
      code: "function Panel() { const theme = localStorage.getItem('theme'); return null; }",
      errors: [{ messageId: "banned" }],
    },
  ],
});

ruleTester.run("no-render-time-work", recast.rules["no-render-time-work"], {
  valid: [
    { code: "function Panel() { return <button onClick={() => { void fetch('/x'); }} />; }" },
    { code: "function format() { return Date.now(); }" },
    { code: "function Panel({ createdAt }) { return <time>{createdAt}</time>; }" },
  ],
  invalid: [
    {
      code: "function Panel() { const id = crypto.randomUUID(); return <span>{id}</span>; }",
      errors: [{ messageId: "banned" }],
    },
    {
      code: "function Panel() { void fetch('/api/status'); return null; }",
      errors: [{ messageId: "banned" }],
    },
    {
      code: "const Panel = () => { const now = Date.now(); return <span>{now}</span>; };",
      errors: [{ messageId: "banned" }],
    },
    {
      code: "const Panel = () => { const now = new Date(); return <span>{now.getTime()}</span>; };",
      errors: [{ messageId: "banned" }],
    },
  ],
});

ruleTester.run("sql-template-guard", recast.rules["sql-template-guard"], {
  valid: [
    { code: "db.prepare(`SELECT * FROM session_v2 WHERE id = ?`).get(id);" },
    { code: "db.prepare(`SELECT ${selectColumns('t', ['a'])} FROM t`).all();" },
    { code: "db.prepare(`SELECT * FROM t WHERE id IN (${placeholders})`).all(...ids);" },
  ],
  invalid: [
    {
      code: "db.prepare(`SELECT * FROM ${table}`).all();",
      errors: [{ messageId: "unsafe" }],
    },
    {
      code: "db.prepare(`SELECT * FROM t WHERE id = ${id}`).get();",
      errors: [{ messageId: "unsafe" }],
    },
  ],
});
