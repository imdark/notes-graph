import { Button, Modal, notify } from '@notesgraph/component';
import { RemoteAgentRunnerService } from '@notesgraph/core/modules/agents';
import { VirtualViewsService } from '@notesgraph/core/modules/virtual-views';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useI18n } from '@notesgraph/i18n';
import { useService } from '@notesgraph/infra';
import { useCallback, useEffect, useState } from 'react';

import * as trackerStyles from './tracker-add-modal.css';
import * as styles from './whatsapp.css';

/** The cloud runner has no WhatsApp for Mac: only wf devices are offered. */
const CLOUD_DEVICE_KEY = 'cloud';

/** Pick the Mac that has WhatsApp; the view is made and read from there. */
export const WhatsAppAddModal = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const t = useI18n();
  const virtualViewsService = useService(VirtualViewsService);
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceId = useService(WorkspaceService).workspace.id;
  const [devices, setDevices] = useState<
    { key: string; name: string }[] | null
  >(null);
  const [target, setTarget] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    remoteRunner
      .agentTargets(workspaceId)
      .then(list => {
        if (!live) return;
        const macs = list.filter(device => device.key !== CLOUD_DEVICE_KEY);
        setDevices(macs);
        setTarget(current => current || macs[0]?.key || '');
      })
      // A local workspace or an unreachable server: no devices to offer.
      .catch(() => live && setDevices([]));
    return () => {
      live = false;
    };
  }, [open, remoteRunner, workspaceId]);

  const handleSubmit = useCallback(async () => {
    if (!target) return;
    setSubmitting(true);
    try {
      await virtualViewsService.addWhatsApp(target);
      onOpenChange(false);
    } catch (error) {
      notify.error({
        title: t['com.notesgraph.virtualViews.add-error'](),
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setSubmitting(false);
    }
  }, [onOpenChange, t, target, virtualViewsService]);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      width={440}
      title={t['com.notesgraph.virtualViews.whatsapp.title']()}
    >
      <div className={trackerStyles.body} data-testid="whatsapp-add-modal">
        <p className={styles.hint}>
          {t['com.notesgraph.virtualViews.whatsapp.description']()}
        </p>
        <label className={trackerStyles.label}>
          {t['com.notesgraph.virtualViews.whatsapp.device']()}
        </label>
        {devices && devices.length === 0 ? (
          <p className={styles.hint} data-testid="whatsapp-no-devices">
            {t['com.notesgraph.virtualViews.whatsapp.no-devices']()}
          </p>
        ) : (
          <select
            className={styles.select}
            value={target}
            disabled={!devices}
            onChange={e => setTarget(e.target.value)}
            data-testid="whatsapp-device"
          >
            {(devices ?? []).map(device => (
              <option key={device.key} value={device.key}>
                {device.name}
              </option>
            ))}
          </select>
        )}
        <div className={trackerStyles.actions}>
          <Button onClick={() => onOpenChange(false)}>
            {t['com.notesgraph.confirmModal.button.cancel']()}
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleSubmit()}
            disabled={!target}
            loading={submitting}
            data-testid="whatsapp-add"
          >
            {t['com.notesgraph.virtualViews.whatsapp.add']()}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
