import { AllDocsIcon } from '@blocksuite/icons/rc';
import { Button } from '@notesgraph/component';
import { AuthHeader } from '@notesgraph/component/auth-components';
import { useAsyncCallback } from '@notesgraph/core/components/hooks/notesgraph-async-hooks';
import { useWorkspaceName } from '@notesgraph/core/components/hooks/use-workspace-info';
import { WorkspaceSelector } from '@notesgraph/core/components/workspace-selector';
import { AuthService, ServerService } from '@notesgraph/core/modules/cloud';
import {
  type ClipFiled,
  type ClipFiling,
  type ClipperInput,
  type ClipTargets,
  ImportClipperService,
} from '@notesgraph/core/modules/import-clipper';
import {
  type WorkspaceMetadata,
  WorkspacesService,
} from '@notesgraph/core/modules/workspace';
import { useI18n } from '@notesgraph/i18n';
import { LiveData, useLiveData, useService } from '@notesgraph/infra';
import track from '@notesgraph/track';
import { cssVar } from '@toeverything/theme';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as styles from './style.css';

// A clip arrives in two messages: a pending one with just the title and link,
// so the note is made at once, then the full one with the page content. An
// older clipper sends only the full one. The clipper repeats each message
// until it is answered, so the first copy is kept and later ones only replace
// the port to answer on.
const pendingInput$ = new LiveData<ClipperInput | null>(null);
const fullInput$ = new LiveData<ClipperInput | null>(null);
const pendingPort$ = new LiveData<MessagePort | null>(null);
const fullPort$ = new LiveData<MessagePort | null>(null);

window.addEventListener('message', event => {
  if (
    typeof event.data === 'object' &&
    event.data.type === 'notesgraph-clipper:import'
  ) {
    const payload: ClipperInput = event.data.payload;
    const input$ = payload.pending ? pendingInput$ : fullInput$;
    const port$ = payload.pending ? pendingPort$ : fullPort$;
    if (!input$.value) input$.value = payload;
    if (event.ports.length > 0) {
      port$.value = event.ports[0];
    }
  }
});

/**
 * Once a note is made, the clipper's popup asks what it can be filed under
 * (`targets`) and files it under the parent and project picked there
 * (`file`). A request names its workspace and note, so it also works in a
 * tab opened after the clip's own tab has closed.
 */
interface ClipperRequest {
  id: string;
  action: 'targets' | 'file';
  workspace: WorkspaceMetadata;
  docId: string;
  filing?: ClipFiling;
}
type ClipperAnswer =
  // `parentId`: the note a `file` request asked for by title. `project`: the
  // parent's project the clip went into, null for none (see ClipFiled).
  | ({ ok: true; targets?: ClipTargets } & ClipFiled)
  | { ok: false; error: string };

// The clipper repeats a request until it is answered, each time with a new
// port, so a request runs once and its answer goes to every port.
const requests = new Map<
  string,
  { ports: MessagePort[]; answer?: ClipperAnswer }
>();
// Requests that arrived before the page's services were there to run them.
const waitingRequests: ClipperRequest[] = [];
let runRequest: ((request: ClipperRequest) => Promise<ClipperAnswer>) | null =
  null;
// The tab stays open until these are done.
const requestsInFlight = new Set<Promise<void>>();
const requestSeen$ = new LiveData(false);

function startRequest(request: ClipperRequest) {
  if (!runRequest) {
    waitingRequests.push(request);
    return;
  }
  const done: Promise<void> = runRequest(request)
    .catch(
      (err): ClipperAnswer => ({
        ok: false,
        error: String(err?.message ?? err),
      })
    )
    .then(answer => {
      const entry = requests.get(request.id);
      if (!entry) return;
      entry.answer = answer;
      for (const port of entry.ports.splice(0)) {
        port.postMessage({ type: 'notesgraph-clipper:answer', ...answer });
      }
    })
    .finally(() => requestsInFlight.delete(done));
  requestsInFlight.add(done);
}

window.addEventListener('message', event => {
  if (
    event.source !== window ||
    typeof event.data !== 'object' ||
    event.data?.type !== 'notesgraph-clipper:request'
  ) {
    return;
  }
  const request: ClipperRequest = event.data.request;
  const port = event.ports.at(0);
  if (!request?.id || !port) return;
  requestSeen$.value = true;
  const known = requests.get(request.id);
  if (known?.answer) {
    port.postMessage({ type: 'notesgraph-clipper:answer', ...known.answer });
  } else if (known) {
    known.ports.push(port);
  } else {
    requests.set(request.id, { ports: [port] });
    startRequest(request);
  }
});

function reply(port: MessagePort | null, type: string, extra?: object) {
  const arg = { type, ...extra };
  if (port) {
    port.postMessage(arg);
  } else {
    window.postMessage(arg);
  }
}

export const Component = () => {
  const importClipperService = useService(ImportClipperService);
  const t = useI18n();
  const session = useService(AuthService).session;
  const notLogin = useLiveData(session.status$) === 'unauthenticated';

  const [importing, setImporting] = useState(false);
  const [importingError, setImportingError] = useState<any>(null);
  const pendingInput = useLiveData(pendingInput$);
  const fullInput = useLiveData(fullInput$);
  // What a new note is made from: the full clip if it is already here.
  const clipperInput = fullInput ?? pendingInput;
  // A note made from the pending clip, waiting for the full one.
  const [pendingDoc, setPendingDoc] = useState<{
    workspace: WorkspaceMetadata;
    docId: string;
  } | null>(null);
  // The page was clipped before; the clipper was told which note has it.
  const [existingDoc, setExistingDoc] = useState(false);
  const fillStarted = useRef(false);
  const isMissingInput = !clipperInput;
  // A tab the clipper opened only to file a note that is already made.
  const filingOnly = useLiveData(requestSeen$) && isMissingInput;
  const workspaceStrategy = clipperInput?.workspace ?? 'select-by-user';
  const serverService = useService(ServerService);
  const workspacesService = useService(WorkspacesService);
  const serverConfig = useLiveData(serverService.server.config$);
  const workspaces = useLiveData(workspacesService.list.workspaces$);
  const [rawSelectedWorkspace, setSelectedWorkspace] =
    useState<WorkspaceMetadata | null>(null);
  const [lastOpenedWorkspaceId] = useState(() =>
    localStorage.getItem('last_workspace_id')
  );
  const selectedWorkspace =
    rawSelectedWorkspace ??
    workspaces.find(w => w.id === lastOpenedWorkspaceId) ??
    workspaces.find(w => w.flavour !== 'local') ??
    workspaces.at(0);
  const selectedWorkspaceName = useWorkspaceName(selectedWorkspace);

  const noWorkspace = workspaces.length === 0;

  useEffect(() => {
    workspacesService.list.revalidate();
  }, [workspacesService]);

  useEffect(() => {
    session.revalidate();
  }, [session]);

  const handleSelectedWorkspace = useCallback(
    (workspaceMetadata: WorkspaceMetadata) => {
      return setSelectedWorkspace(workspaceMetadata);
    },
    []
  );

  const handleCreatedWorkspace = useCallback(
    (payload: { metadata: WorkspaceMetadata; defaultDocId?: string }) => {
      return setSelectedWorkspace(payload.metadata);
    },
    []
  );

  const handleSuccess = useCallback(() => {
    track.clipper.$.$.createDoc();
    reply(fullPort$.value, 'notesgraph-clipper:import:success');
    // A parent or project picked in the clipper's popup may still be saving.
    Promise.allSettled(requestsInFlight)
      .then(() => window.close())
      .catch(console.error);
  }, []);

  useEffect(() => {
    runRequest = async request => {
      if (request.action === 'targets') {
        const targets = await importClipperService.listClipTargets(
          request.workspace,
          request.docId
        );
        return { ok: true, targets };
      }
      const filed = await importClipperService.fileClippedDoc(
        request.workspace,
        request.docId,
        request.filing ?? {}
      );
      return { ok: true, ...filed };
    };
    for (const request of waitingRequests.splice(0)) startRequest(request);
    return () => {
      runRequest = null;
    };
  }, [importClipperService]);

  // Once a note exists: done if it holds the full clip, otherwise tell the
  // clipper the note is made and wait for the page content.
  const handleCreated = useCallback(
    (input: ClipperInput, workspace: WorkspaceMetadata, docId: string) => {
      if (input.pending) {
        // The clipper files the note by these (see ClipperRequest).
        reply(pendingPort$.value, 'notesgraph-clipper:import:created', {
          workspace: { id: workspace.id, flavour: workspace.flavour },
          docId,
        });
        setPendingDoc({ workspace, docId });
      } else {
        handleSuccess();
      }
    },
    [handleSuccess]
  );

  const handleImportToSelectedWorkspace = useAsyncCallback(async () => {
    if (clipperInput && selectedWorkspace) {
      // save the last opened workspace id
      localStorage.setItem('last_workspace_id', selectedWorkspace.id);
      setImporting(true);
      try {
        if (
          clipperInput.pending &&
          clipperInput.reuseExisting &&
          clipperInput.sourceUrl
        ) {
          const existingId = await importClipperService.findClippedDoc(
            selectedWorkspace,
            clipperInput.sourceUrl
          );
          if (existingId) {
            // The clipper links to this note and stops; it sends no content.
            reply(pendingPort$.value, 'notesgraph-clipper:import:created', {
              workspace: {
                id: selectedWorkspace.id,
                flavour: selectedWorkspace.flavour,
              },
              docId: existingId,
              existing: true,
            });
            setExistingDoc(true);
            return;
          }
        }
        const docId = await importClipperService.importToWorkspace(
          selectedWorkspace,
          clipperInput
        );
        handleCreated(clipperInput, selectedWorkspace, docId);
      } catch (err) {
        setImportingError(err);
      } finally {
        setImporting(false);
      }
    }
  }, [clipperInput, handleCreated, importClipperService, selectedWorkspace]);

  const handleImportToNewWorkspace = useAsyncCallback(async () => {
    if (!clipperInput) {
      return;
    }
    setImporting(true);
    try {
      const flavour = 'notesgraph-cloud';
      const { workspaceId, docId } =
        await importClipperService.importToNewWorkspace(
          flavour,
          'Workspace',
          clipperInput
        );
      handleCreated(clipperInput, { id: workspaceId, flavour }, docId);
    } catch (err) {
      setImportingError(err);
    } finally {
      setImporting(false);
    }
  }, [clipperInput, handleCreated, importClipperService]);

  useEffect(() => {
    if (!pendingDoc || !fullInput || fillStarted.current) return;
    fillStarted.current = true;
    setImporting(true);
    importClipperService
      .fillClippedDoc(pendingDoc.workspace, pendingDoc.docId, fullInput)
      .then(handleSuccess)
      .catch(err => {
        console.error('Filling the clipped note failed', err);
        setImportingError(err);
        setImporting(false);
      });
  }, [pendingDoc, fullInput, importClipperService, handleSuccess]);

  // The note is made but the page content hasn't come yet.
  const waitingForContent = !!pendingDoc && !importingError;

  const handleClickSignIn = useCallback(() => {
    window.open(
      `/sign-in?redirect_uri=${encodeURIComponent('CLOSE_POPUP')}`,
      '_blank',
      'popup'
    );
  }, []);

  const autoImportTriggered = useRef(false);

  useEffect(() => {
    if (isMissingInput) {
      return;
    }
    // use ref to avoid multiple auto import
    // and make sure the following code only runs once
    if (autoImportTriggered.current) {
      return;
    }
    autoImportTriggered.current = true;

    // if not login, we don't auto import
    if (notLogin) {
      return;
    }

    // if the workspace strategy is last-open-workspace, we automatically click the import button
    if (
      workspaceStrategy === 'last-open-workspace' &&
      selectedWorkspace?.id === lastOpenedWorkspaceId
    ) {
      handleImportToSelectedWorkspace();
    }
  }, [
    workspaceStrategy,
    selectedWorkspace,
    handleImportToSelectedWorkspace,
    lastOpenedWorkspaceId,
    isMissingInput,
    notLogin,
  ]);

  // Once the note is made, importing again would make a second one.
  const disabled =
    isMissingInput || importing || notLogin || !!pendingDoc || existingDoc;

  if (notLogin) {
    // not login
    return (
      <div className={styles.container}>
        <AuthHeader
          className={styles.authHeader}
          title={t['com.notesgraph.auth.sign.in']()}
          subTitle={serverConfig.serverName}
        />
        <Button
          className={styles.mainButton}
          variant="primary"
          onClick={handleClickSignIn}
        >
          {t['com.notesgraph.auth.sign.in']()}
        </Button>
      </div>
    );
  }

  if (filingOnly) {
    return (
      <div className={styles.container}>
        <AllDocsIcon className={styles.mainIcon} />
        <p className={styles.desc}>Filing the clipped note…</p>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <AllDocsIcon className={styles.mainIcon} />
      <h6 className={styles.mainTitle}>
        {t['com.notesgraph.import-clipper.dialog.createDocFromClipper']()}
      </h6>
      {existingDoc ? (
        <p className={styles.desc}>
          This page was clipped before. The clipper links to that note.
        </p>
      ) : waitingForContent ? (
        <p className={styles.desc}>
          Note created. Adding the page’s text and images…
        </p>
      ) : noWorkspace ? (
        <p className={styles.desc}>A new workspace will be created.</p>
      ) : (
        <>
          <p className={styles.desc}>Choose a workspace.</p>
          <WorkspaceSelector
            workspaceMetadata={selectedWorkspace}
            onSelectWorkspace={handleSelectedWorkspace}
            onCreatedWorkspace={handleCreatedWorkspace}
            className={styles.workspaceSelector}
            showArrowDownIcon
            disable={disabled}
            menuContentOptions={{
              side: 'top',
              style: {
                maxHeight: 'min(600px, calc(50vh + 50px))',
                width: 352,
                maxWidth: 'calc(100vw - 20px)',
              },
            }}
          />
        </>
      )}
      <div className={styles.buttonContainer}>
        {importingError && (
          <span style={{ color: cssVar('warningColor') }}>
            {t['com.notesgraph.import-clipper.dialog.errorImport']()}
          </span>
        )}
        {isMissingInput ? (
          <span style={{ color: cssVar('warningColor') }}>
            {t['com.notesgraph.import-clipper.dialog.errorLoad']()}
          </span>
        ) : selectedWorkspace ? (
          <Button
            className={styles.mainButton}
            variant={disabled ? 'secondary' : 'primary'}
            loading={disabled}
            disabled={disabled}
            onClick={handleImportToSelectedWorkspace}
            data-testid="import-clipper-to-workspace-btn"
          >
            {selectedWorkspaceName &&
              t['com.notesgraph.import-clipper.dialog.createDocToWorkspace']({
                workspace: selectedWorkspaceName,
              })}
          </Button>
        ) : (
          <Button
            className={styles.mainButton}
            variant="primary"
            loading={disabled}
            disabled={disabled}
            onClick={handleImportToNewWorkspace}
          >
            {t[
              'com.notesgraph.import-clipper.dialog.createDocToNewWorkspace'
            ]()}
          </Button>
        )}
      </div>
    </div>
  );
};
