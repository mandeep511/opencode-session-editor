import assert from "node:assert/strict";
import { act, type ReactElement } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";

/**
 * Selector granularity is the core of the web performance work: changing the
 * theme must not re-render a component that only reads the project filter, and
 * staging a message must not re-render the rest of the transcript. This test
 * mounts the real store's hooks with a test renderer and counts renders.
 */

const globalRecord = globalThis as unknown as Record<string, unknown>;
globalRecord.window = globalThis;
globalRecord.document = { documentElement: { dataset: {} } };
globalRecord.localStorage = { getItem: () => null, setItem: () => {} };
globalRecord.matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { actions, useActions, useAppState } = await import("../src/web/store");

let filterRenders = 0;
let themeRenders = 0;
let derivedRenders = 0;
let firstActions: ReturnType<typeof useActions> | null = null;

function FilterProbe(): ReactElement {
  const value = useAppState((state) => state.projectFilter);
  filterRenders += 1;
  return <span>{value ?? "none"}</span>;
}

function ThemeProbe(): ReactElement {
  const value = useAppState((state) => state.theme);
  themeRenders += 1;
  return <span>{value}</span>;
}

function DerivedProbe(): ReactElement {
  // A selector that returns a new object is safe because useAppState caches the
  // last snapshot and accepts an equality function. Without that cache this
  // shape is the classic useSyncExternalStore infinite-render bug.
  const value = useAppState((current) => ({ filter: current.projectFilter }), (a, b) => a.filter === b.filter);
  derivedRenders += 1;
  return <span>{value.filter ?? ""}</span>;
}

function ActionsProbe(): null {
  firstActions = useActions();
  return null;
}

let renderer: ReactTestRenderer | null = null;
act(() => {
  renderer = create(
    <>
      <FilterProbe />
      <ThemeProbe />
      <DerivedProbe />
      <ActionsProbe />
    </>,
  );
});

assert.equal(filterRenders, 1, "filter probe renders once on mount");
assert.equal(themeRenders, 1, "theme probe renders once on mount");
assert.equal(derivedRenders, 1, "derived probe renders once on mount");

// A theme change must not touch the filter or derived selectors.
act(() => { actions.setTheme("dark"); });
assert.equal(themeRenders, 2, "theme probe re-renders when theme changes");
assert.equal(filterRenders, 1, "filter probe ignores an unrelated theme change");
assert.equal(derivedRenders, 1, "derived selector with equality ignores an unrelated change");

// A filter change must not touch the theme selector.
act(() => { actions.setProjectFilter("prj_test"); });
assert.equal(filterRenders, 2, "filter probe re-renders when its slice changes");
assert.equal(themeRenders, 2, "theme probe ignores an unrelated filter change");
assert.equal(derivedRenders, 2, "derived selector re-renders when its equality key changes");

// Actions are a stable object, shared by every component.
assert.ok(firstActions, "actions probe captured the actions object");
assert.equal(firstActions, actions, "useActions returns the exported actions object");

act(() => { renderer!.unmount(); });
console.info("  ok   selectors isolate unrelated state changes");
console.info("  ok   derived selectors are cached and can supply an equality key");
console.info("  ok   useActions keeps a stable identity");
