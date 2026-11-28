import { Button, notify } from '@notesgraph/component';
import {
  type AgentRun,
  AgentRunsStore,
  CLOUD_DEVICE_KEY,
  RemoteAgentRunnerService,
  type RemoteJob,
} from '@notesgraph/core/modules/agents';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useState } from 'react';

import * as styles from './agents.css';

/** Where a run is moving to, as the person reads it. */
const placeName = (deviceKey: string) =>
  deviceKey === CLOUD_DEVICE_KEY ? 'the cloud' : deviceKey;

/**
 * Whether a run can be moved to the cloud from its log: a device run that
 * is going (or waiting to start) or that failed there. A run already in the
 * cloud, or one being handed over, can't.
 */
export const canMoveToCloud = (
  run: Pick<AgentRun, 'status' | 'remoteJobId' | 'deviceKey'>,
  jobStatus: RemoteJob['status'] | null
) =>
  !!run.remoteJobId &&
  !!run.deviceKey &&
  run.deviceKey !== CLOUD_DEVICE_KEY &&
  (run.status === 'error' ||
    (run.status === 'running' && jobStatus !== 'moved'));

/**
 * Continue in the cloud: move a device run (a laptop's, say) to the
 * server's runner, which goes on from the last checkpoint the device sent.
 * A run whose device still reports is stopped there after a last
 * checkpoint; one whose device went quiet, or that failed, moves at once.
 * The run keeps its row: it is attached to the job it goes on as.
 */
export const AgentRunMove = ({
  run,
  jobStatus,
  moveTo,
}: {
  run: AgentRun;
  jobStatus: RemoteJob['status'] | null;
  /** The device a hand-over is under way to, from the job. */
  moveTo: string | null;
}) => {
  const enabled = useLiveData(
    useService(FeatureFlagService).flags.enable_move_run_to_cloud.$
  );
  const remoteRunner = useService(RemoteAgentRunnerService);
  const runsStore = useService(AgentRunsStore);
  const workspaceService = useService(WorkspaceService);
  const [moving, setMoving] = useState(false);
  const jobId = run.remoteJobId;

  const move = useCallback(() => {
    if (!jobId) return;
    setMoving(true);
    remoteRunner
      .move(workspaceService.workspace.id, jobId)
      .then(job => {
        if (job.id === jobId) {
          notify({
            title: 'Moving to the cloud',
            message: `${run.deviceKey} is sending its last checkpoint; the run goes on in the cloud in a minute or two.`,
          });
          return;
        }
        runsStore.reattach(run.id, job.id, job.deviceKey);
        notify.success({
          title: 'Continues in the cloud',
          message:
            job.status === 'queued'
              ? 'Queued on the cloud runner. Its log goes on here.'
              : 'Its log goes on here.',
        });
      })
      .catch(err =>
        notify.error({
          title: "Couldn't move the run",
          message: err instanceof Error ? err.message : String(err),
        })
      )
      .finally(() => setMoving(false));
  }, [jobId, remoteRunner, run.deviceKey, run.id, runsStore, workspaceService]);

  if (!enabled || !canMoveToCloud(run, jobStatus)) return null;
  if (moveTo) {
    return (
      <span className={styles.hint} data-testid="agent-run-log-moving">
        Moving to {placeName(moveTo)}: waiting for {run.deviceKey} to send its
        last checkpoint.
      </span>
    );
  }
  return (
    <Button
      disabled={moving}
      onClick={move}
      tooltip={`Go on with this run on the server, from the last checkpoint ${run.deviceKey} sent: its files, branch and conversation. Use it before you shut ${run.deviceKey}, or after.`}
      data-testid="agent-run-log-move-to-cloud"
    >
      Continue in the cloud
    </Button>
  );
};
