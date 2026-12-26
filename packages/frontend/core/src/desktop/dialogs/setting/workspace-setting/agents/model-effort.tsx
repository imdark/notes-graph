import {
  Button,
  Menu,
  MenuItem,
  MenuTrigger,
  notify,
} from '@notesgraph/component';
import { FetchService } from '@notesgraph/core/modules/cloud';
import { useService } from '@notesgraph/infra';
import { useCallback, useEffect, useState } from 'react';

import * as styles from './styles.css';

const PATH = '/api/registry/agent-routes';

interface Choice {
  model: string;
  effort: string;
}

interface RouteRow {
  kind: string;
  default: Choice;
  saved: Choice | null;
}

interface Routes {
  models: string[];
  efforts: string[];
  routes: RouteRow[];
}

/** What each kind of run is, as the server's router tells them apart. */
const KINDS: Record<string, { name: string; desc: string }> = {
  research: { name: 'Research', desc: 'Runs of the research agent' },
  'code-hard': {
    name: 'Hard code task',
    desc: 'Says refactor, debug, design and the like, has 5+ items, or is long',
  },
  code: { name: 'Code task', desc: 'Any other change in a repo' },
  'code-small': {
    name: 'Small code change',
    desc: 'A typo, rename, label or version bump',
  },
  'notes-hard': {
    name: 'Notes task that needs thought',
    desc: 'Says research, design, plan and the like, or is long',
  },
  notes: { name: 'Notes task', desc: 'Any other work in your notes' },
  'notes-chore': {
    name: 'Notes chore',
    desc: 'A short tag, rename, summary or tidy-up',
  },
};

/** The server's message for a failed request, or its status. */
async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    return (JSON.parse(text) as { message?: string }).message ?? text;
  } catch {
    return text.slice(0, 200) || `HTTP ${res.status}`;
  }
}

/** The saved choices to send, with one kind changed or (null) reset. */
export function withChoice(
  routes: RouteRow[],
  kind: string,
  choice: Choice | null
): Record<string, Choice> {
  const saved: Record<string, Choice> = {};
  for (const row of routes) {
    const next = row.kind === kind ? choice : row.saved;
    if (next) saved[row.kind] = next;
  }
  return saved;
}

const Picker = ({
  value,
  options,
  onPick,
  testId,
}: {
  value: string;
  options: string[];
  onPick: (value: string) => void;
  testId: string;
}) => (
  <Menu
    items={options.map(option => (
      <MenuItem
        key={option}
        selected={option === value}
        onSelect={() => onPick(option)}
      >
        {option}
      </MenuItem>
    ))}
  >
    <MenuTrigger className={styles.routePicker} data-testid={testId}>
      {value}
    </MenuTrigger>
  </Menu>
);

/**
 * The Claude model and effort each kind of agent run starts on. The server
 * picks the kind from the task; a row set here replaces its default from the
 * next run on. Hidden on a server with no agent registry.
 */
export const ModelAndEffort = () => {
  const fetchService = useService(FetchService);
  const [routes, setRoutes] = useState<Routes | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    fetchService
      .fetchRaw(PATH, { cache: 'no-store' })
      .then(async res => {
        if (!live || !res.ok) return;
        setRoutes((await res.json()) as Routes);
      })
      .catch(() => {
        // No registry, or offline: the section stays hidden.
      });
    return () => {
      live = false;
    };
  }, [fetchService]);

  const save = useCallback(
    (kind: string, choice: Choice | null) => {
      if (!routes) return;
      setSaving(true);
      fetchService
        .fetchRaw(PATH, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            saved: withChoice(routes.routes, kind, choice),
          }),
        })
        .then(async res => {
          if (!res.ok) throw new Error(await errorText(res));
          setRoutes((await res.json()) as Routes);
        })
        .catch((err: unknown) => {
          notify.error({
            title: "Couldn't save the model and effort",
            message: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => setSaving(false));
    },
    [fetchService, routes]
  );

  if (!routes) return null;

  return (
    <div data-testid="agent-model-effort">
      <div className={styles.groupTitle}>Model and effort</div>
      <div className={styles.groupDesc}>
        The Claude model and how much thinking each kind of run starts on.
        Changes apply from the next run. For one run, put #model:opus or
        #effort:high in its note.
      </div>
      <div className={styles.list} style={{ marginTop: 8 }}>
        {routes.routes.map(row => {
          const current = row.saved ?? row.default;
          const kind = KINDS[row.kind] ?? { name: row.kind, desc: '' };
          return (
            <div
              key={row.kind}
              className={styles.row}
              data-testid={`agent-route-${row.kind}`}
            >
              <div className={styles.rowText} style={{ flex: 1 }}>
                <div className={styles.rowName}>{kind.name}</div>
                <div className={styles.groupDesc}>{kind.desc}</div>
              </div>
              <Picker
                value={current.model}
                options={routes.models}
                onPick={model => save(row.kind, { ...current, model })}
                testId={`agent-route-${row.kind}-model`}
              />
              <Picker
                value={current.effort}
                options={routes.efforts}
                onPick={effort => save(row.kind, { ...current, effort })}
                testId={`agent-route-${row.kind}-effort`}
              />
              <Button
                variant="plain"
                disabled={saving || !row.saved}
                onClick={() => save(row.kind, null)}
                tooltip={`Default: ${row.default.model}, ${row.default.effort}`}
                data-testid={`agent-route-${row.kind}-reset`}
              >
                {row.saved ? 'Reset' : 'Default'}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
