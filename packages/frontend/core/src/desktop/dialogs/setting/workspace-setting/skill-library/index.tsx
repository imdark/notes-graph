import { ArrowDownSmallIcon, ArrowRightSmallIcon } from '@blocksuite/icons/rc';
import {
  Button,
  Checkbox,
  Input,
  useConfirmModal,
} from '@notesgraph/component';
import { SettingHeader } from '@notesgraph/component/setting-components';
import {
  type AgentDraft,
  AgentsService,
  CLAUDE_CODE_MODEL,
  CLOUD_DEVICE_KEY,
  DEFAULT_MAX_STEPS,
  defaultSkillsFor,
  type LibraryItem,
  type LibraryPreview,
  RemoteAgentRunnerService,
} from '@notesgraph/core/modules/agents';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useService } from '@notesgraph/infra';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';

import * as agentStyles from '../agents/styles.css';
import * as styles from './styles.css';

/** How often the page looks again while an analysis is running. */
const POLL_MS = 10_000;

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const PLACEMENT: Record<string, string> = {
  any: 'Cloud or a device',
  cloud: 'Cloud runner',
  device: 'A device',
};

const PLATFORM: Record<string, string> = {
  macos: 'macOS',
  linux: 'Linux',
  windows: 'Windows',
};

function stateText(item: LibraryItem): string {
  switch (item.analysisState) {
    case 'running':
      return 'Analyzing…';
    case 'failed':
      return 'Analysis failed';
    case 'done': {
      const analysis = item.analysis;
      const parts = [
        analysis?.platforms.length
          ? `${analysis.platforms.map(p => PLATFORM[p] ?? p).join(' or ')} only`
          : '',
        analysis?.dependencies.length
          ? `needs ${analysis.dependencies.map(d => d.command).join(', ')}`
          : '',
      ].filter(Boolean);
      return parts.length
        ? parts.join(' · ').replace(/^./, c => c.toUpperCase())
        : 'Analyzed';
    }
    default:
      return 'Not analyzed';
  }
}

/**
 * A NotesGraph agent made from an imported agent file: Claude Code on the
 * Cloud runner, given the model's own skills and the library entry, which
 * carries the permissions approved for it.
 */
export const agentDraftFromLibrary = (item: LibraryItem): AgentDraft => ({
  name: item.name,
  instructions: item.agent?.instructions ?? '',
  kind: 'worker',
  harness: 'remote',
  model: CLAUDE_CODE_MODEL,
  deviceKey: CLOUD_DEVICE_KEY,
  tools: [],
  skills: [...defaultSkillsFor(CLAUDE_CODE_MODEL), item.ref],
  targets: ['doc'],
  output: 'panel',
  maxSteps: DEFAULT_MAX_STEPS,
  enabled: true,
});

/**
 * Settings → Skill library: skills and agents imported from GitHub, each
 * with what its analysis found it needs (plugins/registry/library on the
 * server).
 */
export const WorkspaceSettingSkillLibrary = () => {
  const runner = useService(RemoteAgentRunnerService);
  const workspaceId = useService(WorkspaceService).workspace.id;
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string>();
  const [devices, setDevices] = useState<{ key: string; name: string }[]>([]);

  const reload = useCallback(async () => {
    try {
      setItems(await runner.library(workspaceId));
      setError(undefined);
    } catch (err) {
      setError(message(err));
    }
  }, [runner, workspaceId]);

  useEffect(() => {
    reload().catch(() => {});
    runner
      .agentTargets(workspaceId)
      .then(list => setDevices(list.filter(d => d.key !== CLOUD_DEVICE_KEY)))
      .catch(() => {});
  }, [reload, runner, workspaceId]);

  const analyzing = items?.some(item => item.analysisState === 'running');
  useEffect(() => {
    if (!analyzing) return;
    const timer = setInterval(() => {
      reload().catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [analyzing, reload]);

  const replace = useCallback((item: LibraryItem) => {
    setItems(list =>
      list ? list.map(other => (other.id === item.id ? item : other)) : list
    );
  }, []);

  const skills = useMemo(
    () => (items ?? []).filter(item => item.kind === 'skill'),
    [items]
  );
  const agents = useMemo(
    () => (items ?? []).filter(item => item.kind === 'agent'),
    [items]
  );

  if (!runner.hasServer) {
    return (
      <>
        <SettingHeader title="Skill library" />
        <p className={agentStyles.hint}>
          This workspace is local. The skill library lives on a NotesGraph
          server, so it needs a cloud workspace.
        </p>
      </>
    );
  }

  return (
    <>
      <SettingHeader
        title="Skill library"
        subtitle="Claude Code skills and agents imported from GitHub. Each is analyzed when it is imported for the programs it runs, where it can run and the permissions it asks for."
      />
      <div className={agentStyles.main}>
        <ImportBox
          workspaceId={workspaceId}
          onImported={imported =>
            setItems(list => {
              const ids = new Set(imported.map(item => item.id));
              return [
                ...(list ?? []).filter(item => !ids.has(item.id)),
                ...imported,
              ].sort((a, b) => a.name.localeCompare(b.name));
            })
          }
        />
        {error ? <span className={styles.error}>{error}</span> : null}
        {items === null && !error ? (
          <span className={agentStyles.hint}>Loading…</span>
        ) : null}
        {items ? (
          <>
            <Group
              title="Skills"
              desc="Give an agent a skill in the agent editor, under Skills."
              items={skills}
              devices={devices}
              workspaceId={workspaceId}
              onChange={replace}
              onRemoved={id =>
                setItems(list => list?.filter(item => item.id !== id) ?? null)
              }
            />
            <Group
              title="Agents"
              desc="Agent files from a repository's agents/ folder. Create a NotesGraph agent from one to run it."
              items={agents}
              devices={devices}
              workspaceId={workspaceId}
              onChange={replace}
              onRemoved={id =>
                setItems(list => list?.filter(item => item.id !== id) ?? null)
              }
            />
          </>
        ) : null}
      </div>
    </>
  );
};

/**
 * Paste a GitHub link, see what it holds, import the chosen items. Also on
 * Settings → Agents → New agent → From GitHub. `onImported` may return the
 * line to show once it is done.
 */
export const ImportBox = ({
  workspaceId,
  onImported,
}: {
  workspaceId: string;
  onImported: (items: LibraryItem[]) => string | void;
}) => {
  const runner = useService(RemoteAgentRunnerService);
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<LibraryPreview | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const find = useCallback(async () => {
    if (!url.trim()) return;
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    try {
      const found = await runner.libraryPreview(workspaceId, url.trim());
      setPreview(found);
      // New and changed items start ticked; ones already imported as they are don't.
      setChosen(
        new Set(
          found.items
            .filter(item => item.existing !== 'same')
            .map(item => item.path)
        )
      );
    } catch (err) {
      setPreview(null);
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }, [runner, url, workspaceId]);

  const runImport = useCallback(async () => {
    if (!preview || !chosen.size) return;
    setBusy(true);
    setError(undefined);
    try {
      const imported = await runner.libraryImport(workspaceId, {
        url: url.trim(),
        sha: preview.sha,
        paths: [...chosen],
      });
      setDone(
        onImported(imported) ||
          `Imported ${imported.length} from ${preview.repo}. Each is being analyzed.`
      );
      setPreview(null);
      setUrl('');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }, [chosen, onImported, preview, runner, url, workspaceId]);

  const toggle = (path: string) =>
    setChosen(set => {
      const next = new Set(set);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className={agentStyles.field}>
      <span className={agentStyles.label}>Import from GitHub</span>
      <div className={styles.importRow}>
        <Input
          className={styles.importInput}
          value={url}
          onChange={setUrl}
          onEnter={() => {
            find().catch(() => {});
          }}
          placeholder="https://github.com/owner/repo or a /tree/ link into a folder"
          data-testid="skill-library-url"
        />
        <Button
          onClick={() => {
            find().catch(() => {});
          }}
          disabled={busy || !url.trim()}
          loading={busy && !preview}
          data-testid="skill-library-find"
        >
          Find skills
        </Button>
      </div>
      <span className={agentStyles.hint}>
        Finds every folder with a SKILL.md, and agent files under an agents/
        folder. A private repository needs a GITHUB_TOKEN secret.
      </span>
      {error ? <span className={styles.error}>{error}</span> : null}
      {done ? <span className={styles.muted}>{done}</span> : null}
      {preview ? (
        <div className={styles.previewList} data-testid="skill-library-preview">
          <span className={styles.muted}>
            {preview.repo} at {preview.ref} ({preview.sha.slice(0, 7)})
            {preview.path ? `, ${preview.path}` : ''}
          </span>
          {preview.items.length ? (
            preview.items.map(item => (
              <label key={item.path} className={styles.previewItem}>
                <Checkbox
                  checked={chosen.has(item.path)}
                  onChange={() => toggle(item.path)}
                />
                <span className={styles.kindBadge}>{item.kind}</span>
                <span>
                  <strong>{item.name}</strong>
                  {item.existing === 'same'
                    ? ' (already imported)'
                    : item.existing === 'changed'
                      ? ' (imported before; this updates it)'
                      : ''}
                  <br />
                  <span className={styles.muted}>
                    {item.description}
                    {item.files ? ` · ${item.files} more files` : ''}
                    {item.skipped ? ` · ${item.skipped} left out` : ''}
                  </span>
                </span>
              </label>
            ))
          ) : (
            <span className={agentStyles.hint}>
              No skills or agents at that link.
            </span>
          )}
          <div className={styles.actions}>
            <Button
              variant="primary"
              onClick={() => {
                runImport().catch(() => {});
              }}
              disabled={busy || !chosen.size}
              loading={busy}
              data-testid="skill-library-import"
            >
              Import {chosen.size || ''}
            </Button>
            <Button onClick={() => setPreview(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

const Group = ({
  title,
  desc,
  items,
  devices,
  workspaceId,
  onChange,
  onRemoved,
}: {
  title: string;
  desc: string;
  items: LibraryItem[];
  devices: { key: string; name: string }[];
  workspaceId: string;
  onChange: (item: LibraryItem) => void;
  onRemoved: (id: string) => void;
}) => (
  <div className={agentStyles.field}>
    <div>
      <div className={agentStyles.groupTitle}>{title}</div>
      <div className={agentStyles.groupDesc}>{desc}</div>
    </div>
    {items.length ? (
      <div className={agentStyles.list}>
        {items.map(item => (
          <ItemRow
            key={item.id}
            item={item}
            devices={devices}
            workspaceId={workspaceId}
            onChange={onChange}
            onRemoved={onRemoved}
          />
        ))}
      </div>
    ) : (
      <div className={agentStyles.empty}>None imported yet.</div>
    )}
  </div>
);

const ItemRow = ({
  item,
  devices,
  workspaceId,
  onChange,
  onRemoved,
}: {
  item: LibraryItem;
  devices: { key: string; name: string }[];
  workspaceId: string;
  onChange: (item: LibraryItem) => void;
  onRemoved: (id: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div
        className={agentStyles.row}
        data-testid={`skill-library-item-${item.name}`}
      >
        <button
          type="button"
          className={agentStyles.rowMain}
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
        >
          {open ? <ArrowDownSmallIcon /> : <ArrowRightSmallIcon />}
          <div className={agentStyles.rowText}>
            <div className={agentStyles.rowName}>{item.name}</div>
            <div className={agentStyles.rowMeta}>{item.description}</div>
          </div>
        </button>
        <span
          className={
            item.analysisState === 'failed'
              ? `${styles.state} ${styles.stateFailed}`
              : styles.state
          }
        >
          {stateText(item)}
        </span>
      </div>
      {open ? (
        <ItemDetails
          item={item}
          devices={devices}
          workspaceId={workspaceId}
          onChange={onChange}
          onRemoved={onRemoved}
        />
      ) : null}
    </>
  );
};

const ItemDetails = ({
  item,
  devices,
  workspaceId,
  onChange,
  onRemoved,
}: {
  item: LibraryItem;
  devices: { key: string; name: string }[];
  workspaceId: string;
  onChange: (item: LibraryItem) => void;
  onRemoved: (id: string) => void;
}) => {
  const runner = useService(RemoteAgentRunnerService);
  const agentsService = useService(AgentsService);
  const { openConfirmModal } = useConfirmModal();
  const [approved, setApproved] = useState(
    () => new Set(item.approvedPermissions)
  );
  const [device, setDevice] = useState(devices[0]?.key ?? '');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const analysis = item.analysis;

  useEffect(() => {
    setApproved(new Set(item.approvedPermissions));
  }, [item.approvedPermissions]);
  useEffect(() => {
    if (!device && devices[0]) setDevice(devices[0].key);
  }, [device, devices]);

  const act = useCallback(async (name: string, work: () => Promise<void>) => {
    setBusy(name);
    setError(undefined);
    setNote(undefined);
    try {
      await work();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(undefined);
    }
  }, []);

  const approvalChanged =
    approved.size !== item.approvedPermissions.length ||
    item.approvedPermissions.some(rule => !approved.has(rule));

  const createAgent = () =>
    act('agent', async () => {
      const made = agentsService.create(
        'workspace',
        agentDraftFromLibrary(item)
      );
      setNote(
        `Made the agent “${made.name}” on the Cloud runner. Change where it runs, its skills or its cost cap under Agents.`
      );
    });

  return (
    <div className={styles.details}>
      <div className={styles.facts}>
        <span className={styles.muted}>From</span>
        <span>
          <a
            className={styles.link}
            href={item.source.url}
            target="_blank"
            rel="noreferrer"
          >
            {item.source.repo}/{item.source.path}
          </a>{' '}
          <span className={styles.muted}>at {item.source.sha.slice(0, 7)}</span>
        </span>
        {item.files.length ? (
          <>
            <span className={styles.muted}>Files</span>
            <span className={styles.code}>{item.files.join(', ')}</span>
          </>
        ) : null}
        {item.kind === 'agent' && item.agent?.tools.length ? (
          <>
            <span className={styles.muted}>Its tools</span>
            <span className={styles.code}>{item.agent.tools.join(', ')}</span>
          </>
        ) : null}
      </div>

      {item.analysisState === 'failed' && item.analysisError ? (
        <span className={styles.error}>{item.analysisError}</span>
      ) : null}
      {item.analysisState === 'running' ? (
        <span className={styles.muted}>
          An agent run on the Cloud runner is reading its files to work out what
          it needs. This page updates when it is done.
        </span>
      ) : null}

      {analysis ? (
        <>
          <div className={styles.section}>
            <span className={styles.sectionTitle}>What it needs</span>
            {analysis.summary ? <span>{analysis.summary}</span> : null}
            <div className={styles.facts}>
              <span className={styles.muted}>System</span>
              <span>
                {analysis.platforms.length
                  ? `${analysis.platforms.map(p => PLATFORM[p] ?? p).join(' or ')} only`
                  : 'Any'}
                {analysis.platformReason ? (
                  <span className={styles.muted}>
                    {' '}
                    ({analysis.platformReason})
                  </span>
                ) : null}
              </span>
              <span className={styles.muted}>Runs on</span>
              <span>
                {PLACEMENT[analysis.placement] ?? analysis.placement}
                {analysis.placementReason ? (
                  <span className={styles.muted}>
                    {' '}
                    ({analysis.placementReason})
                  </span>
                ) : null}
              </span>
              {analysis.needs.network ||
              analysis.needs.browser ||
              analysis.needs.gpu ? (
                <>
                  <span className={styles.muted}>Also</span>
                  <span>
                    {[
                      analysis.needs.network && 'network',
                      analysis.needs.browser && 'a browser',
                      analysis.needs.gpu && 'a GPU',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </>
              ) : null}
              {analysis.secrets.length ? (
                <>
                  <span className={styles.muted}>Secrets</span>
                  <span className={styles.code}>
                    {analysis.secrets.join(', ')}
                  </span>
                </>
              ) : null}
            </div>
            {analysis.notes ? (
              <span className={styles.muted}>{analysis.notes}</span>
            ) : null}
          </div>

          <div className={styles.section}>
            <span className={styles.sectionTitle}>Programs</span>
            {analysis.dependencies.length ? (
              <>
                <div className={styles.facts}>
                  {analysis.dependencies.map(dep => (
                    <Fragment key={dep.command}>
                      <span className={styles.code}>{dep.command}</span>
                      <span className={styles.code}>
                        {dep.install ?? 'no install command known'}
                      </span>
                    </Fragment>
                  ))}
                </div>
                {devices.length ? (
                  <div className={styles.actions}>
                    <select
                      className={agentStyles.select}
                      value={device}
                      onChange={e => setDevice(e.target.value)}
                      aria-label="Device to install on"
                    >
                      {devices.map(d => (
                        <option key={d.key} value={d.key}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      onClick={() => {
                        act('prepare', async () => {
                          await runner.libraryPrepare(
                            workspaceId,
                            item.id,
                            device
                          );
                          setNote(
                            'Started a run on that device to install what is missing. It asks before each install; follow it under Agents → runs.'
                          );
                        }).catch(() => {});
                      }}
                      disabled={!device || !!busy}
                      loading={busy === 'prepare'}
                    >
                      Install on this device
                    </Button>
                  </div>
                ) : (
                  <span className={styles.muted}>
                    Register a device that runs agents to install these on it
                    ahead of time.
                  </span>
                )}
              </>
            ) : (
              <span className={styles.muted}>
                No programs beyond a usual system.
              </span>
            )}
          </div>

          <div className={styles.section}>
            <span className={styles.sectionTitle}>Permissions</span>
            {analysis.permissions.length ? (
              <>
                <span className={styles.muted}>
                  Ticked ones are allowed without asking in every run given this{' '}
                  {item.kind}.
                </span>
                {analysis.permissions.map(rule => {
                  const can = item.approvable.includes(rule);
                  return (
                    <label key={rule} className={styles.permission}>
                      <Checkbox
                        checked={approved.has(rule)}
                        disabled={!can}
                        onChange={() =>
                          setApproved(set => {
                            const next = new Set(set);
                            if (next.has(rule)) next.delete(rule);
                            else next.add(rule);
                            return next;
                          })
                        }
                      />
                      <span className={styles.code}>{rule}</span>
                      {can ? null : (
                        <span className={styles.muted}>
                          keeps asking: it can deploy, publish or delete
                        </span>
                      )}
                    </label>
                  );
                })}
                {approvalChanged ? (
                  <div className={styles.actions}>
                    <Button
                      variant="primary"
                      onClick={() => {
                        act('approve', async () => {
                          onChange(
                            await runner.libraryApprove(workspaceId, item.id, [
                              ...approved,
                            ])
                          );
                        }).catch(() => {});
                      }}
                      loading={busy === 'approve'}
                    >
                      Save permissions
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <span className={styles.muted}>
                It asks for nothing beyond what agents already have.
              </span>
            )}
          </div>
        </>
      ) : null}

      {error ? <span className={styles.error}>{error}</span> : null}
      {note ? <span className={styles.muted}>{note}</span> : null}

      <div className={styles.actions}>
        {item.kind === 'agent' ? (
          <Button
            variant="primary"
            onClick={() => {
              createAgent().catch(() => {});
            }}
            loading={busy === 'agent'}
          >
            Create agent
          </Button>
        ) : null}
        <Button
          onClick={() => {
            act('analyze', async () => {
              onChange(await runner.libraryAnalyze(workspaceId, item.id));
            }).catch(() => {});
          }}
          disabled={item.analysisState === 'running' || !!busy}
          loading={busy === 'analyze'}
        >
          {item.analysisState === 'none' ? 'Analyze' : 'Analyze again'}
        </Button>
        <Button
          variant="error"
          onClick={() =>
            openConfirmModal({
              title: `Remove “${item.name}”?`,
              description:
                item.kind === 'skill'
                  ? 'Agents given it stop getting it on their next run.'
                  : 'Agents made from it keep their instructions, but lose the permissions approved here.',
              confirmText: 'Remove',
              confirmButtonOptions: { variant: 'error' },
              onConfirm: async () => {
                await runner.libraryRemove(workspaceId, item.id);
                onRemoved(item.id);
              },
            })
          }
          disabled={!!busy}
        >
          Remove
        </Button>
      </div>
    </div>
  );
};
