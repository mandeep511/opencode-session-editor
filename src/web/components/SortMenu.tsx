import { useActions, useAppState } from "../store";
import { Icon } from "../icons";
import type { ProjectSort, SessionSort } from "../sort";
import { Menu } from "./Menu";

interface SortOption<T extends string> {
  value: T;
  label: string;
  glyph: string;
}

const SESSION_OPTIONS: SortOption<SessionSort>[] = [
  { value: "updated", label: "Last updated", glyph: "↓" },
  { value: "title", label: "Title A–Z", glyph: "A–Z" },
  { value: "created", label: "Created", glyph: "↓" },
  { value: "messages", label: "Most messages", glyph: "#" },
];

const PROJECT_OPTIONS: SortOption<ProjectSort>[] = [
  { value: "name", label: "Name A–Z", glyph: "A–Z" },
  { value: "recent", label: "Recent activity", glyph: "↓" },
  { value: "sessions", label: "Most sessions", glyph: "#" },
];

function OptionRow({
  label,
  glyph,
  selected,
  onClick,
}: {
  label: string;
  glyph: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      className="sort-option"
      onClick={onClick}
    >
      <span className="sort-glyph" aria-hidden="true">{glyph}</span>
      <span>{label}</span>
      {selected && <Icon name="check" size={13} className="sort-check" />}
    </button>
  );
}

/**
 * Sorting has three independent layers: the flat rail, the folder order, and
 * the sessions inside each folder. The panel keeps them in one place and stays
 * open while you try an order, so the rail behind it can settle before you
 * commit to it.
 */
export function SortMenu() {
  const view = useAppState((state) => state.view);
  const listSort = useAppState((state) => state.listSort);
  const treeSessionSort = useAppState((state) => state.treeSessionSort);
  const treeProjectSort = useAppState((state) => state.treeProjectSort);
  const actions = useActions();

  const changed =
    listSort !== "updated" || treeSessionSort !== "updated" || treeProjectSort !== "name";

  return (
    <Menu label="Arrange sessions" icon="sort" iconSize={15} className="rail-sort" popClassName="sort-pop">
      {(close) => (
        <>
          <div className="sort-head">
            <h3>Arrange</h3>
            {changed && (
              <button type="button" className="sort-reset" onClick={actions.resetSorts}>
                Reset all
              </button>
            )}
          </div>

          {view === "tree" && (
            <div className="sort-group" role="group" aria-label="Folders">
              <span className="sort-group-label">
                <Icon name="folder" size={11} /> Folders
              </span>
              {PROJECT_OPTIONS.map((option) => (
                <OptionRow
                  key={option.value}
                  label={option.label}
                  glyph={option.glyph}
                  selected={treeProjectSort === option.value}
                  onClick={() => actions.setTreeProjectSort(option.value)}
                />
              ))}
            </div>
          )}

          <div
            className="sort-group"
            data-layer={view === "tree" ? "nested" : undefined}
            role="group"
            aria-label={view === "tree" ? "Sessions in folders" : "Sessions"}
          >
            <span className="sort-group-label">
              <Icon name={view === "tree" ? "tree" : "list"} size={11} />
              {view === "tree" ? "Sessions in folders" : "Sessions"}
            </span>
            {SESSION_OPTIONS.map((option) => (
              <OptionRow
                key={option.value}
                label={option.label}
                glyph={option.glyph}
                selected={(view === "tree" ? treeSessionSort : listSort) === option.value}
                onClick={() =>
                  view === "tree"
                    ? actions.setTreeSessionSort(option.value)
                    : actions.setListSort(option.value)
                }
              />
            ))}
          </div>

          <div className="sort-foot">
            <span>Saved on this device</span>
            <button type="button" className="sort-done" onClick={() => close()}>
              Done
            </button>
          </div>
        </>
      )}
    </Menu>
  );
}
