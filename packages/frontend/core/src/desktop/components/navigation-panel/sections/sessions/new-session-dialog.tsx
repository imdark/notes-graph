import { Button, Checkbox, Modal } from '@notesgraph/component';
import {
  AgentsService,
  FleetService,
  NewSessionService,
  SESSION_AGENT_NAME,
  SESSION_MODELS,
  sessionAgents,
  sessionBlocker,
  sessionDeviceKey,
  type SessionKind,
  sessionMachines,
  type SessionModelId,
  sessionPlaceholder,
  sessionProjects,
  TERMINAL_HARNESSES,
  type TerminalHarnessId,
  TerminalService,
} from '@notesgraph/core/modules/agents';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useLiveData, useService } from '@notesgraph/infra';
import { cssVarV2 } from '@toeverything/theme/v2';
import { useEffect, useMemo, useState } from 'react';

import * as styles from '../../../../dialogs/setting/workspace-setting/agents/styles.css';
import * as sessionStyles from './styles.css';

const KINDS: { value: SessionKind; label: string; note: string }[] = [
  {
    value: 'terminal',
    label: 'Terminal session',
    note: 'Claude Code, Codex or a shell, live in the browser',
  },
  {
    value: 'agent',
    label: 'Agent run',
    note: 'An agent works on a request and reports back',
  },
];

/** The built-in agent, offered first; made the first time it is used. */
const DEFAULT_AGENT = '';
/** No model picked: the harness's own default, or the server's router. */
const DEFAULT_MODEL = '';

/**
 * "+ Start new session": what kind, the project (a repo with a folder
 * registered on a machine) and where it runs (one of those machines), then
 * the harness or the agent and its request, and optionally a title and the
 * model to run on. Starting lands on the Agents
 * page, on the new terminal or the new run's log.
 */
export const NewSessionDialog = ({ onClose }: { onClose: () => void }) => {
  const fleet = useService(FleetService);
  const terminals = useService(TerminalService);
  const agentsService = useService(AgentsService);
  const newSession = useService(NewSessionService);
  const workbench = useService(WorkbenchService).workbench;

  const devices = useLiveData(fleet.devices$);
  const devicesLoaded = useLiveData(fleet.loaded$);
  const terminalDevices = useLiveData(terminals.devices$);
  const agents = useLiveData(agentsService.agents$);

  useEffect(() => {
    fleet.ensureLoaded().catch(() => {});
    return terminals.follow();
  }, [fleet, terminals]);

  const machines = useMemo(
    () => sessionMachines(devices, terminalDevices),
    [devices, terminalDevices]
  );
  const projects = useMemo(() => sessionProjects(machines), [machines]);
  const runAs = useMemo(
    () =>
      sessionAgents(agents).filter(agent => agent.name !== SESSION_AGENT_NAME),
    [agents]
  );

  const [kind, setKind] = useState<SessionKind>('terminal');
  const [projectId, setProjectId] = useState('');
  const [machineKey, setMachineKey] = useState('');
  const [harness, setHarness] = useState<TerminalHarnessId>('claude');
  const [agentId, setAgentId] = useState(DEFAULT_AGENT);
  const [request, setRequest] = useState('');
  const [title, setTitle] = useState('');
  const [model, setModel] = useState<SessionModelId | typeof DEFAULT_MODEL>(
    DEFAULT_MODEL
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const project = projects.find(p => p.id === projectId);
  // With a project, only the machines that have a folder of it.
  const targets = project
    ? project.places.map(place => place.machine)
    : machines;
  const machine =
    targets.find(m => m.key === machineKey) ??
    // Nothing picked, or the pick isn't one of this project's machines: the
    // first that can take this kind of session, else the first.
    targets.find(m => !sessionBlocker(kind, m, undefined)) ??
    targets[0];
  const folder = project?.places.find(
    place => place.machine.key === machine?.key
  )?.folder;

  // The models are Claude's; another harness starts on its own.
  const takesModel = kind === 'agent' || harness === 'claude';

  const blocker = sessionBlocker(kind, machine, folder);
  const canStart =
    !busy && !blocker && (kind === 'terminal' || !!request.trim());

  const start = async () => {
    if (!machine || !canStart) return;
    setBusy(true);
    setError(null);
    try {
      if (kind === 'terminal') {
        const session = await terminals.start({
          deviceKey: machine.key,
          harness,
          folderKey: folder?.key,
          title: title.trim() || undefined,
          model: (takesModel && model) || undefined,
        });
        // The terminal on the Agents page picks it up from here.
        terminals.wanted$.setValue(session);
        workbench.open('/agents');
      } else {
        const { runId } = await newSession.startAgentRun({
          agent: runAs.find(agent => agent.id === agentId),
          deviceKey: sessionDeviceKey(machine, folder),
          request,
          title: title.trim() || undefined,
          model: model || undefined,
        });
        workbench.open(
          runId ? `/agents?job=${encodeURIComponent(runId)}` : '/agents'
        );
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={open => !open && onClose()}
      width={520}
      title="Start a new session"
      description="Runs on one of your machines, in a project folder registered there."
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          marginTop: 12,
        }}
        data-testid="new-session-dialog"
      >
        <div className={styles.field}>
          <span className={styles.label}>Kind</span>
          <div className={styles.checkGrid} role="radiogroup">
            {KINDS.map(option => (
              <label
                key={option.value}
                className={styles.check}
                title={option.note}
              >
                <Checkbox
                  role="radio"
                  aria-checked={kind === option.value}
                  checked={kind === option.value}
                  onChange={() => setKind(option.value)}
                  data-testid={`new-session-kind-${option.value}`}
                />
                {option.label}
              </label>
            ))}
          </div>
          <span className={styles.hint}>
            {KINDS.find(option => option.value === kind)?.note}
          </span>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="new-session-project">
            Project
          </label>
          <select
            id="new-session-project"
            className={styles.select}
            value={projectId}
            onChange={e => setProjectId(e.target.value)}
            data-testid="new-session-project"
          >
            <option value="">No project (the machine’s own folder)</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {folder?.path ? (
            <span className={styles.hint}>{folder.path}</span>
          ) : devicesLoaded && projects.length === 0 ? (
            <span className={styles.hint}>
              No project folders are registered yet. Register a repo folder on a
              machine with wf to pick it here.
            </span>
          ) : null}
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="new-session-target">
            Runs on
          </label>
          <select
            id="new-session-target"
            className={styles.select}
            value={machine?.key ?? ''}
            onChange={e => setMachineKey(e.target.value)}
            disabled={targets.length === 0}
            data-testid="new-session-target"
          >
            {targets.length === 0 ? (
              <option value="">
                {devicesLoaded ? 'No machine registered' : 'Loading machines…'}
              </option>
            ) : null}
            {targets.map(m => (
              <option key={m.key} value={m.key}>
                {m.name}
              </option>
            ))}
          </select>
          {blocker && targets.length > 0 ? (
            <span className={styles.hint} data-testid="new-session-blocker">
              {blocker}
            </span>
          ) : null}
        </div>

        {kind === 'terminal' ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="new-session-harness">
              Open
            </label>
            <select
              id="new-session-harness"
              className={styles.select}
              value={harness}
              onChange={e => setHarness(e.target.value as TerminalHarnessId)}
              data-testid="new-session-harness"
            >
              {TERMINAL_HARNESSES.map(h => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="new-session-agent">
                Agent
              </label>
              <select
                id="new-session-agent"
                className={styles.select}
                value={agentId}
                onChange={e => setAgentId(e.target.value)}
                data-testid="new-session-agent"
              >
                <option value={DEFAULT_AGENT}>Claude Code</option>
                {runAs.map(agent => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="new-session-request">
                Request
              </label>
              <textarea
                id="new-session-request"
                className={styles.textarea}
                value={request}
                onChange={e => setRequest(e.target.value)}
                placeholder="What should it do?"
                data-testid="new-session-request"
              />
              <span className={styles.hint}>
                Written as a to-do in the “Agent sessions” note, where the agent
                reports back.
              </span>
            </div>
          </>
        )}

        {takesModel ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="new-session-model">
              Model
            </label>
            <select
              id="new-session-model"
              className={styles.select}
              value={model}
              onChange={e =>
                setModel(
                  e.target.value as SessionModelId | typeof DEFAULT_MODEL
                )
              }
              data-testid="new-session-model"
            >
              <option value={DEFAULT_MODEL}>
                {kind === 'agent'
                  ? 'Picked for the request'
                  : 'Claude Code’s default'}
              </option>
              {SESSION_MODELS.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className={styles.field}>
          <label className={styles.label} htmlFor="new-session-title">
            Title
          </label>
          <input
            id="new-session-title"
            className={sessionStyles.input}
            value={title}
            onChange={e => setTitle(e.target.value)}
            maxLength={80}
            placeholder={
              kind === 'agent'
                ? 'Optional. Otherwise the agent names its run.'
                : `Optional. Otherwise “${sessionPlaceholder(harness)} (n)”, then what it works on.`
            }
            data-testid="new-session-title"
          />
        </div>

        {error ? (
          <span
            role="alert"
            className={styles.hint}
            style={{ color: cssVarV2('status/error') }}
            data-testid="new-session-error"
          >
            {error}
          </span>
        ) : null}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 8,
          marginTop: 16,
        }}
      >
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          onClick={() => void start()}
          disabled={!canStart}
          data-testid="new-session-start"
        >
          {busy ? 'Starting…' : 'Start session'}
        </Button>
      </div>
    </Modal>
  );
};
