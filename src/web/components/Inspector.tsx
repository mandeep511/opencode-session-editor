import { useState, type ReactNode } from "react";
import type { BranchInfo, CommitSummary, DiffSummary, FieldDiff, Issue } from "../../shared/types";
import { useActions, useAppState, useHasEdits } from "../store";
import { Icon } from "../icons";
import { formatDateTime, formatCount, relativeTime, shortHash, summarizeValue, truncate } from "../format";

const NO_ISSUES: Issue[] = [];

export function Inspector({ onClose, variant = "panel" }: { onClose: () => void; variant?: "panel" | "sheet" }) {
  const tab = useAppState((state) => state.tab);
  const changes = useAppState((state) => state.validation?.diff.total ?? 0);
  const issues = useAppState((state) =>
    state.validation ? state.validation.issues : state.manifest ? state.manifest.issues : NO_ISSUES,
  );
  const historyCount = useAppState((state) => state.history.commits.length);
  const actions = useActions();
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;

  return (
    <aside className={variant === "sheet" ? "inspector mobile-sheet-panel" : "inspector"} aria-label="Changes, checks and history">
      <div className="inspector-head">
        <div className="tabs" role="tablist" aria-label="Inspector sections">
          <TabButton id="changes" label="Changes" count={changes} active={tab === "changes"} onClick={() => actions.setTab("changes")} />
          <TabButton
            id="checks"
            label="Checks"
            count={errors + warnings}
            tone={errors > 0 ? "danger" : warnings > 0 ? "warn" : undefined}
            active={tab === "checks"}
            onClick={() => actions.setTab("checks")}
          />
          <TabButton id="history" label="History" count={historyCount} active={tab === "history"} onClick={() => actions.setTab("history")} />
        </div>
        <button className="icon-btn inspector-close" onClick={onClose} aria-label="Close details panel" autoFocus={variant === "sheet"}>
          <Icon name="x" size={15} />
        </button>
      </div>

      <div className="inspector-body">
        {tab === "changes" && <ChangesPanel />}
        {tab === "checks" && <ChecksPanel />}
        {tab === "history" && <HistoryPanel />}
      </div>

      <ApplyBar />
    </aside>
  );
}

function TabButton({
  id,
  label,
  count,
  active,
  tone,
  onClick,
}: {
  id: string;
  label: string;
  count: number;
  active: boolean;
  tone?: "danger" | "warn";
  onClick: () => void;
}) {
  return (
    <button
      id={`tab-${id}`}
      className="tab"
      role="tab"
      aria-selected={active}
      data-active={active || undefined}
      onClick={onClick}
    >
      {label}
      {count > 0 && <span className="tab-count" data-tone={tone}>{count}</span>}
    </button>
  );
}

function ChangesPanel() {
  const validation = useAppState((state) => state.validation);
  const touchSession = useAppState((state) => state.applyForm.touch_session);
  const hasEdits = useHasEdits();
  const actions = useActions();
  const diff: DiffSummary | null = validation?.diff ?? null;

  if (!hasEdits) {
    return (
      <div className="panel-empty">
        <Icon name="git-commit" size={22} />
        <h2>Nothing staged yet</h2>
        <p>Edits are held here until you apply them. The database is untouched until then.</p>
        <p className="muted small">Select text in a message, edit a field, or change the title.</p>
      </div>
    );
  }

  if (!diff) {
    return (
      <div className="panel-loading">
        <div className="skeleton-line" />
        <div className="skeleton-line short" />
        <div className="skeleton-line" />
        <div className="skeleton-line short" />
      </div>
    );
  }

  const empty = diff.total === 0;

  return (
    <div className="changes">
      {validation?.conflict && (
        <div className="conflict-banner">
          <Icon name="alert" size={16} />
          <div>
            <strong>Changed on disk</strong>
            <p>OpenCode wrote to this session after it was loaded. Reload to see the new values, or discard your edits.</p>
            <div className="banner-actions">
              <button className="btn btn-small" onClick={() => void actions.reloadSession(true)}>Reload and keep edits</button>
              <button className="btn btn-small btn-quiet" onClick={() => void actions.reloadSession(false)}>Discard edits</button>
            </div>
          </div>
        </div>
      )}

      {empty && !touchSession && (
        <div className="panel-empty compact">
          <p>No net changes. Your edits match the stored values.</p>
        </div>
      )}

      {diff.session.length > 0 && (
        <DiffGroup title="Session">
          {diff.session.map((field) => (
            <DiffRow key={field.path} field={field} onDiscard={() => actions.discardSession(field.path.replace(/^session\./, ""))} />
          ))}
        </DiffGroup>
      )}

      {diff.project.length > 0 && (
        <DiffGroup title="Project">
          {diff.project.map((field) => (
            <DiffRow key={field.path} field={field} onDiscard={() => actions.discardProject(field.path.replace(/^project\./, ""))} />
          ))}
        </DiffGroup>
      )}

      {(diff.directories_added.length > 0 || diff.directories_removed.length > 0) && (
        <DiffGroup title="Project folders">
          {diff.directories_added.map((directory) => (
            <div className="diff-row" key={`add-${directory}`}>
              <div className="diff-main">
                <span className="diff-label">Add folder</span>
                <span className="diff-values mono">{truncate(directory, 52)}</span>
              </div>
              <button className="icon-btn" onClick={actions.discardDirectories} aria-label="Discard folder changes" title="Discard">
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
          {diff.directories_removed.map((directory) => (
            <div className="diff-row" key={`remove-${directory}`}>
              <div className="diff-main">
                <span className="diff-label">Remove folder</span>
                <span className="diff-values mono">{truncate(directory, 52)}</span>
              </div>
              <button className="icon-btn" onClick={actions.discardDirectories} aria-label="Discard folder changes" title="Discard">
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
        </DiffGroup>
      )}

      {diff.instructions.length > 0 && (
        <DiffGroup title="Memories">
          {diff.instructions.map((field) => (
            <DiffRow key={field.path} field={field} onDiscard={actions.discardInstructions} />
          ))}
        </DiffGroup>
      )}

      {diff.messages_updated.length > 0 && (
        <DiffGroup title="Edited messages">
          {diff.messages_updated.map((message) => (
            <div className="diff-row" key={message.id}>
              <div className="diff-main">
                <span className="diff-label">{message.label}</span>
                {message.preview && <span className="diff-preview">{truncate(message.preview, 120)}</span>}
                <span className="diff-chips">
                  {message.fields.map((field) => <span className="chip chip-quiet" key={field}>{field}</span>)}
                </span>
              </div>
              <button className="icon-btn" onClick={() => actions.discardMessage(message.id)} aria-label="Discard message edit" title="Discard">
                <Icon name="undo" size={13} />
              </button>
            </div>
          ))}
        </DiffGroup>
      )}

      {diff.messages_inserted.length > 0 && (
        <DiffGroup title="New messages">
          {diff.messages_inserted.map((message) => (
            <div className="diff-row" key={message.id}>
              <div className="diff-main">
                <span className="diff-label">{message.label}</span>
                <span className="chip chip-stage">new</span>
              </div>
              <button className="icon-btn" onClick={() => actions.discardMessage(message.client_key ?? message.id)} aria-label="Discard new message" title="Discard">
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
        </DiffGroup>
      )}

      {diff.messages_deleted.length > 0 && (
        <DiffGroup title="Deleted messages">
          {diff.messages_deleted.map((message) => (
            <div className="diff-row" key={message.id}>
              <div className="diff-main">
                <span className="diff-label">{message.label}</span>
                <span className="chip chip-danger">delete</span>
              </div>
              <button className="btn btn-small btn-quiet" onClick={() => actions.undeleteMessage(message.id)}>Keep</button>
            </div>
          ))}
        </DiffGroup>
      )}
    </div>
  );
}

function DiffGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="diff-group">
      <h3 className="diff-group-title">{title}</h3>
      <div className="diff-group-body">{children}</div>
    </section>
  );
}

function DiffRow({ field, onDiscard }: { field: FieldDiff; onDiscard: () => void }) {
  return (
    <div className="diff-row">
      <div className="diff-main">
        <span className="diff-label">
          {field.label}
          {field.risk === "high" && <span className="risk-tag">high impact</span>}
        </span>
        <span className="diff-values">
          <span className="diff-before" title={summarizeValue(field.before, 400)}>{summarizeValue(field.before, 90)}</span>
          <Icon name="arrow-right" size={12} />
          <span className="diff-after" title={summarizeValue(field.after, 400)}>{summarizeValue(field.after, 90)}</span>
        </span>
      </div>
      <button className="icon-btn" onClick={onDiscard} aria-label={`Discard ${field.label}`} title="Discard this change">
        <Icon name="undo" size={13} />
      </button>
    </div>
  );
}

function ChecksPanel() {
  const validation = useAppState((state) => state.validation);
  const manifest = useAppState((state) => state.manifest);
  const activity = useAppState((state) => state.activity);
  const manifestIssues = useAppState((state) => state.manifest?.issues ?? NO_ISSUES);
  const issues = validation ? validation.issues : manifestIssues;
  const actions = useActions();
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const info = issues.filter((issue) => issue.severity === "info");
  const busy = activity?.busy ?? manifest?.busy ?? false;

  return (
    <div className="checks">
      <div className="check-activity" data-busy={busy || undefined}>
        <span className="pulse" data-tone={busy ? undefined : "idle"} />
        <div>
          <strong>{busy ? "Session is working" : "Session is idle"}</strong>
          <p>
            {busy
              ? "OpenCode is mid-turn. Recast holds writes until it finishes; Apply shows the live check."
              : "No turn is writing to this session. A live patch can land as soon as you apply."}
          </p>
        </div>
      </div>

      {validation?.conflict && (
        <div className="conflict-banner">
          <Icon name="alert" size={16} />
          <div>
            <strong>Concurrent change</strong>
            <p>{validation.conflict_detail ?? "The session changed on disk."}</p>
            <div className="banner-actions">
              <button className="btn btn-small" onClick={() => void actions.reloadSession(true)}>Reload and keep edits</button>
              <button className="btn btn-small btn-quiet" onClick={() => void actions.reloadSession(false)}>Discard edits</button>
            </div>
          </div>
        </div>
      )}

      {issues.length === 0 && (
        <div className="panel-empty checks-clear">
          <span className="clear-mark"><Icon name="check" size={18} /></span>
          <h2>All checks pass</h2>
          <p>The schema, paths, message shapes and time fields are valid for this session.</p>
        </div>
      )}

      {errors.length > 0 && <IssueGroup title={`${errors.length} blocking`} issues={errors} onFocus={actions.focusPath} />}
      {warnings.length > 0 && <IssueGroup title={`${warnings.length} warning${warnings.length === 1 ? "" : "s"}`} issues={warnings} onFocus={actions.focusPath} />}
      {info.length > 0 && <IssueGroup title={`${info.length} note${info.length === 1 ? "" : "s"}`} issues={info} onFocus={actions.focusPath} />}

      <p className="checks-foot">
        Checks run against the value you are about to write, not only the stored one. Recast repeats the critical ones
        inside the write transaction.
      </p>
    </div>
  );
}

function IssueGroup({ title, issues, onFocus }: { title: string; issues: Issue[]; onFocus: (path: string) => void }) {
  return (
    <section className="issue-group">
      <h3 className="issue-group-title">{title}</h3>
      <ul className="issue-list">
        {issues.map((issue) => (
          <li key={issue.id}>
            <button className="issue" data-severity={issue.severity} onClick={() => onFocus(issue.path)}>
              <span className="issue-icon">
                <Icon name={issue.severity === "error" ? "alert" : issue.severity === "warning" ? "alert" : "info"} size={15} />
              </span>
              <span className="issue-body">
                <span className="issue-title">{issue.title}</span>
                <span className="issue-detail">{issue.detail}</span>
                {issue.fix && <span className="issue-fix">{issue.fix}</span>}
                <span className="issue-path mono">{issue.path}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HistoryPanel() {
  const history = useAppState((state) => state.history);
  const activeId = useAppState((state) => state.activeId);
  const defaultBranch = useAppState((state) => state.boot?.config.default_branch ?? "main");
  const applyBranch = useAppState((state) => state.applyForm.branch);
  const actions = useActions();
  const [branchInput, setBranchInput] = useState("");
  const [creating, setCreating] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  const currentBranch = applyBranch || defaultBranch;

  const branches: BranchInfo[] = history.branches.length > 0
    ? history.branches
    : [{ name: currentBranch, session_id: activeId ?? "", head: null, created_at: 0, updated_at: 0 }];

  const branchHead = history.branches.find((branch) => branch.name === currentBranch)?.head ?? null;
  const headId = branchHead ?? (history.branches.length === 0 ? history.commits[0]?.id ?? null : null);

  return (
    <div className="history">
      <div className="branch-row">
        <label className="select-wrap select-small branch-select">
          <Icon name="branch" size={14} />
          <select
            value={currentBranch}
            onChange={(event) => {
              actions.setApplyForm({ branch: event.target.value });
              void actions.refreshHistory();
            }}
            aria-label="History branch"
          >
            {branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
          </select>
          <Icon name="chevron-down" size={12} />
        </label>
        <button className="btn btn-small btn-quiet" onClick={() => setCreating((value) => !value)}>
          <Icon name="plus" size={13} /> Branch
        </button>
      </div>

      {creating && (
        <div className="branch-create">
          <input
            className="input"
            value={branchInput}
            placeholder="branch-name"
            onChange={(event) => setBranchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && branchInput.trim()) {
                void actions.createBranch(branchInput.trim());
                setBranchInput("");
                setCreating(false);
              }
            }}
          />
          <button
            className="btn btn-small btn-primary"
            disabled={!branchInput.trim()}
            onClick={() => {
              void actions.createBranch(branchInput.trim());
              setBranchInput("");
              setCreating(false);
            }}
          >
            Create
          </button>
        </div>
      )}

      {history.commits.length === 0 ? (
        <div className="panel-empty">
          <Icon name="clock" size={22} />
          <h2>No commits yet</h2>
          <p>Applied edits appear here with their inverse, so you can restore any earlier state without guessing.</p>
        </div>
      ) : (
        <ol className="commit-list">
          {history.commits.map((commit) => (
            <CommitRow
              key={commit.id}
              commit={commit}
              head={headId === commit.id}
              onRestore={() => setConfirmRestore(commit.id)}
              confirming={confirmRestore === commit.id}
              onCancel={() => setConfirmRestore(null)}
              onConfirm={() => { setConfirmRestore(null); void actions.restoreCommit(commit.id); }}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function CommitRow({
  commit,
  head,
  onRestore,
  confirming,
  onCancel,
  onConfirm,
}: {
  commit: CommitSummary;
  head: boolean;
  onRestore: () => void;
  confirming: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const actions = useActions();
  return (
    <li className="commit" data-head={head || undefined}>
      <span className="commit-node" aria-hidden="true" />
      <div className="commit-body">
        <div className="commit-head">
          <span className="mono commit-hash">{shortHash(commit.id)}</span>
          <span className="commit-kind" data-kind={commit.kind}>{commit.kind}</span>
          {head && <span className="chip chip-quiet">head</span>}
          <span className="commit-time" title={formatDateTime(commit.created_at)}>{relativeTime(commit.created_at)}</span>
        </div>
        <p className="commit-message">{commit.message}</p>
        <div className="commit-meta">
          <span>{commit.author}</span>
          <span>{formatCount(commit.stats.total)} changes</span>
          <span>{commit.mode ?? "not applied"}</span>
          {commit.backup_id && <span className="mono">{truncate(commit.backup_id, 18)}</span>}
        </div>
        {confirming ? (
          <div className="commit-confirm">
            <Icon name="alert" size={14} />
            <span>Restore this commit? This writes a new commit and takes a snapshot first.</span>
            <div className="commit-confirm-actions">
              <button className="btn btn-small btn-primary" onClick={onConfirm}>Restore</button>
              <button className="btn btn-small btn-quiet" onClick={onCancel}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="commit-actions">
            <button className="link-btn" onClick={onRestore} disabled={head}>Restore this state</button>
            <button
              className="link-btn"
              onClick={() => { void navigator.clipboard.writeText(commit.id); actions.notify("ok", "Commit id copied"); }}
            >
              Copy id
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function ApplyBar() {
  const hasEdits = useHasEdits();
  const changes = useAppState((state) => state.validation?.diff.total ?? 0);
  const validating = useAppState((state) => state.validating);
  const conflict = useAppState((state) => state.validation?.conflict ?? false);
  const issues = useAppState((state) =>
    state.validation ? state.validation.issues : state.manifest ? state.manifest.issues : NO_ISSUES,
  );
  const opencodeRunning = useAppState((state) => state.boot?.health.opencode_running ?? false);
  const busy = useAppState((state) => state.activity?.busy ?? state.manifest?.busy ?? false);
  const actions = useActions();
  if (!hasEdits) return null;
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;

  return (
    <div className="apply-bar">
      <div className="apply-summary">
        <span className="apply-count">
          {validating ? "Checking" : `${formatCount(changes)} ${changes === 1 ? "change" : "changes"}`}
        </span>
        <span className="apply-note" data-busy={busy || undefined}>
          {errors > 0
            ? `${errors} blocking issue${errors === 1 ? "" : "s"}`
            : warnings > 0
              ? `${warnings} warning${warnings === 1 ? "" : "s"} to review`
              : busy
                ? "Session working · writes held"
                : opencodeRunning
                  ? "Live patch · OpenCode running"
                  : "Live patch · OpenCode closed"}
        </span>
      </div>
      <button
        className="btn btn-primary apply-button"
        onClick={actions.openApply}
        disabled={!hasEdits || errors > 0 || validating || conflict}
      >
        Review &amp; apply
        <Icon name="arrow-right" size={15} />
      </button>
      {conflict && (
        <div className="apply-conflict">
          <Icon name="alert" size={14} />
          <span>The session changed on disk.</span>
          <button className="link-btn" onClick={() => void actions.reloadSession(true)}>Reload</button>
        </div>
      )}
    </div>
  );
}
