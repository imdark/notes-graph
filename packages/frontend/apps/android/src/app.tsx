import { Container } from '@blocksuite/notesgraph/global/di';
import {
  docLinkBaseURLMiddleware,
  MarkdownAdapter,
  titleMiddleware,
} from '@blocksuite/notesgraph/shared/adapters';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { InAppBrowser } from '@capgo/inappbrowser';
import { notify } from '@notesgraph/component';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { NotesGraphContext } from '@notesgraph/core/components/context';
import { AppFallback } from '@notesgraph/core/mobile/components/app-fallback';
import { DebugConsole } from '@notesgraph/core/mobile/components/debug-console';
import { configureMobileModules } from '@notesgraph/core/mobile/modules';
import {
  createKeyboardChanges,
  type KeyboardChange,
  VirtualKeyboardProvider,
} from '@notesgraph/core/mobile/modules/virtual-keyboard';
import { router } from '@notesgraph/core/mobile/router';
import { configureCommonModules } from '@notesgraph/core/modules';
import { configureTerminalSocketAuth } from '@notesgraph/core/modules/agents';
import { AIButtonProvider } from '@notesgraph/core/modules/ai-button';
import { AppLockProvider } from '@notesgraph/core/modules/app-lock';
import {
  AuthProvider,
  AuthService,
  DefaultServerService,
  ServerScope,
  ServerService,
  ServersService,
  ValidatorProvider,
} from '@notesgraph/core/modules/cloud';
import { registerNativePreviewHandlers } from '@notesgraph/core/modules/code-block-preview-renderer';
import { DocsService } from '@notesgraph/core/modules/doc';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { GlobalContextService } from '@notesgraph/core/modules/global-context';
import { I18nProvider } from '@notesgraph/core/modules/i18n';
import {
  importWhatsAppExports,
  isWhatsAppExportShare,
} from '@notesgraph/core/modules/import/whatsapp';
import { JournalService } from '@notesgraph/core/modules/journal';
import { LifecycleService } from '@notesgraph/core/modules/lifecycle';
import { ReadAloudProvider } from '@notesgraph/core/modules/read-aloud';
import {
  configureLocalStorageStateStorageImpls,
  NbstoreProvider,
} from '@notesgraph/core/modules/storage';
import { PopupWindowProvider } from '@notesgraph/core/modules/url';
import { ClientSchemeProvider } from '@notesgraph/core/modules/url/providers/client-schema';
import { SpeechToTextProvider } from '@notesgraph/core/modules/voice-tasks';
import {
  configureBrowserWorkbenchModule,
  WorkbenchService,
} from '@notesgraph/core/modules/workbench';
import {
  type Workspace,
  WorkspacesService,
} from '@notesgraph/core/modules/workspace';
import { configureBrowserWorkspaceFlavours } from '@notesgraph/core/modules/workspace-engine';
import { getWorkerUrl } from '@notesgraph/env/worker';
import { I18n } from '@notesgraph/i18n';
import { Framework, FrameworkRoot, getCurrentStore } from '@notesgraph/infra';
import { OpClient } from '@notesgraph/infra/op';
import { StoreManagerClient } from '@notesgraph/nbstore/worker/client';
import { setTelemetryTransport } from '@notesgraph/track';
import { AsyncCall } from 'async-call-rpc';
import { useTheme } from 'next-themes';
import { Suspense, useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';

import { setupAgentPush } from './agent-push-glue';
import { setupBackgroundSyncManifest } from './background-sync-glue';
import { ModalConfigProvider } from './modal-config';
import { setupNoteWidget } from './note-widget-glue';
import { AgentPush } from './plugins/agent-push';
import { AIButton } from './plugins/ai-button';
import { AppLock } from './plugins/app-lock';
import { Auth } from './plugins/auth';
import { HashCash } from './plugins/hashcash';
import { NbStoreNativeDBApis } from './plugins/nbstore';
import { NotesGraphTheme } from './plugins/notesgraph-theme';
import { Preview } from './plugins/preview';
import {
  deleteEndpointToken,
  readEndpointToken,
  writeEndpointToken,
} from './proxy';
import { nativeReadAloud } from './read-aloud-glue';
import { createNativeSpeechToText } from './speech-to-text-glue';

const storeManagerClient = createStoreManagerClient();
setTelemetryTransport(storeManagerClient.telemetry);
// No cookie reaches the server from here: sign the terminal socket in with
// the token, as the sync socket does.
configureTerminalSocketAuth(readEndpointToken);
window.addEventListener('beforeunload', () => {
  storeManagerClient.dispose();
});

const future = {
  v7_startTransition: true,
} as const;

const framework = new Framework();
configureCommonModules(framework);
configureBrowserWorkbenchModule(framework);
configureLocalStorageStateStorageImpls(framework);
configureBrowserWorkspaceFlavours(framework);
configureMobileModules(framework);
framework.impl(NbstoreProvider, {
  realtime: storeManagerClient.realtime,
  openStore(key, options) {
    const { store, dispose } = storeManagerClient.open(key, options);
    return {
      store,
      dispose: () => {
        dispose();
      },
    };
  },
});
// Route auth through the native Capacitor plugin (native JWT flow) instead of
// the default web cookie fetch. MUST be registered before `framework.provider()`
// below — once the provider (and the default server scope) is created, a later
// override no longer lands, so login would silently fall back to the web/cookie
// path (which fails cross-origin in the WebView → login loop).
framework.scope(ServerScope).override(AuthProvider, resolver => {
  const serverService = resolver.get(ServerService);
  const endpoint = serverService.server.baseUrl;
  return {
    async signInMagicLink(email, linkToken, clientNonce) {
      const { token } = await Auth.signInMagicLink({
        endpoint,
        email,
        token: linkToken,
        clientNonce,
      });
      await writeEndpointToken(endpoint, token);
    },
    async signInOauth(code, state, _provider, clientNonce) {
      const { token } = await Auth.signInOauth({
        endpoint,
        code,
        state,
        clientNonce,
      });
      await writeEndpointToken(endpoint, token);
      return {};
    },
    async signInPassword(credential) {
      const { token } = await Auth.signInPassword({
        endpoint,
        ...credential,
      });
      await writeEndpointToken(endpoint, token);
    },
    async signInOpenAppSignInCode(code) {
      const { token } = await Auth.signInOpenApp({
        endpoint,
        code,
      });
      await writeEndpointToken(endpoint, token);
    },
    async signOut() {
      // While the session can still say whose phone this is: stop agent
      // pushes for this account. Best effort; never blocks signing out.
      await AgentPush.unregister({ server: endpoint }).catch(() => {});
      const token = await readEndpointToken(endpoint);
      try {
        await Auth.signOut({ endpoint, token });
      } finally {
        await deleteEndpointToken(endpoint);
      }
    },
  };
});

const frameworkProvider = framework.provider();

// Keep the native background push-sync manifest in step with the app state.
setupBackgroundSyncManifest(frameworkProvider);
// Phone notifications when an agent run is waiting on the user.
setupAgentPush(frameworkProvider);
// Tell home-screen note widgets which workspace to read from.
setupNoteWidget(frameworkProvider);

registerNativePreviewHandlers({
  renderMermaidSvg: request => Preview.renderMermaidSvg(request),
  renderTypstSvg: request => Preview.renderTypstSvg(request),
});

framework.impl(PopupWindowProvider, {
  open: (url: string) => {
    InAppBrowser.open({
      url: url,
    }).catch(console.error);
  },
});

framework.impl(ClientSchemeProvider, {
  getClientScheme() {
    return 'notesgraph';
  },
});

const keyboardSubscribers = new Set<(change: KeyboardChange) => void>();
let listeningToKeyboard = false;

// A dialog lifted above the keyboard is shorter than it was when its text box
// was focused, which can leave the box scrolled out of the dialog's view.
// Centred, so the buttons under it (Send) show too.
function revealFocusedField() {
  const field = document.activeElement;
  if (
    (field instanceof HTMLTextAreaElement ||
      field instanceof HTMLInputElement) &&
    field.closest('[role="dialog"]')
  ) {
    field.scrollIntoView({ block: 'center' });
  }
}

// One pair of native listeners for the app's lifetime, shared by every editor.
// Capacitor's bridge keeps each listener's callback in a global map that
// `handle.remove()` never clears, so a listener per editor kept every closed
// editor (and its whole doc) in memory until the WebView was killed for it.
function listenToKeyboard() {
  if (listeningToKeyboard) return;
  listeningToKeyboard = true;
  const changes = createKeyboardChanges(change =>
    keyboardSubscribers.forEach(subscriber => subscriber(change))
  );
  Keyboard.addListener('keyboardWillShow', info => {
    changes
      .show(async () => {
        const navBarHeight = (await NotesGraphTheme.getSystemNavBarHeight())
          .height;
        return {
          // When an physical keyboard is connected, the virtual keyboard height is 0,
          // even though the `keyboardWillShow` event is still triggered.
          visible: info.keyboardHeight !== 0,
          height: info.keyboardHeight - navBarHeight,
        };
      })
      .then(revealFocusedField)
      .catch(console.error);
  }).catch(console.error);
  Keyboard.addListener('keyboardWillHide', () => {
    changes.hide();
  }).catch(console.error);
  // Android closes the keyboard when the app goes to the background, but the
  // paused WebView can miss `keyboardWillHide`. If the keyboard comes back on
  // resume, `keyboardWillShow` fires again.
  CapacitorApp.addListener('pause', () => {
    changes.hide();
  }).catch(console.error);
}

framework.impl(VirtualKeyboardProvider, {
  show: () => {
    Keyboard.show().catch(console.error);
  },
  hide: () => {
    // In some cases, the keyboard will show again. for example, it will show again
    // when this function is called in click event of button. It may be a bug of
    // android webview or capacitor.
    setTimeout(() => {
      Keyboard.hide().catch(console.error);
    });
  },
  onChange: callback => {
    keyboardSubscribers.add(callback);
    listenToKeyboard();
    return () => {
      keyboardSubscribers.delete(callback);
    };
  },
});

framework.impl(ValidatorProvider, {
  async validate(_challenge, resource) {
    const res = await HashCash.hash({ challenge: resource });
    return res.value;
  },
});

framework.impl(AIButtonProvider, {
  presentAIButton: () => {
    return AIButton.present();
  },
  dismissAIButton: () => {
    return AIButton.dismiss();
  },
});

framework.impl(AppLockProvider, {
  getState: () => AppLock.getState(),
  setEnabled: enabled => AppLock.setEnabled({ enabled }),
});

framework.impl(SpeechToTextProvider, p => {
  const { flags } = p.get(FeatureFlagService);
  return createNativeSpeechToText(() => flags.enable_streaming_dictation.value);
});

framework.impl(ReadAloudProvider, nativeReadAloud);

// ------ some apis for native ------
(window as any).getCurrentServerBaseUrl = () => {
  const globalContextService = frameworkProvider.get(GlobalContextService);
  const currentServerId = globalContextService.globalContext.serverId.get();
  const serversService = frameworkProvider.get(ServersService);
  const defaultServerService = frameworkProvider.get(DefaultServerService);
  const currentServer =
    (currentServerId ? serversService.server$(currentServerId).value : null) ??
    defaultServerService.server;
  return currentServer.baseUrl;
};
type SharePayload = {
  text?: string;
  title?: string;
  /** Shared images, copied into the app's cache by native (SharedImages). */
  images?: { path: string; type: string }[];
  /** A shared .txt or .zip, e.g. a WhatsApp chat export (SharedFiles). */
  files?: { path: string; type: string; name: string }[];
};

// A copy native has since pruned is left out rather than failing the share.
async function readSharedImages(images: SharePayload['images'] = []) {
  const blobs: Blob[] = [];
  for (const { path, type } of images) {
    try {
      const response = await fetch(Capacitor.convertFileSrc(path));
      if (!response.ok) {
        throw new Error(`Couldn't read the shared image (${response.status})`);
      }
      blobs.push(new Blob([await response.arrayBuffer()], { type }));
    } catch (err) {
      console.error(err);
    }
  }
  return blobs;
}

// As readSharedImages, keeping each file's name: it names the chat.
async function readSharedFiles(files: SharePayload['files'] = []) {
  const read: File[] = [];
  for (const { path, type, name } of files) {
    try {
      const response = await fetch(Capacitor.convertFileSrc(path));
      if (!response.ok) {
        throw new Error(`Couldn't read the shared file (${response.status})`);
      }
      read.push(new File([await response.arrayBuffer()], name, { type }));
    } catch (err) {
      console.error(err);
    }
  }
  return read;
}

// A WhatsApp "Export chat" shared to us: the chat's note is made on the first
// share and gets only the new messages after that. Open it and say how many
// came in, since a re-share can add nothing.
async function importSharedChat(workspace: Workspace, files: File[]) {
  // A long chat takes a while; say so until it's in.
  const progressToast = notify(
    { title: I18n['com.notesgraph.import.whatsapp.importing']() },
    { duration: Infinity }
  );
  try {
    const results = await importWhatsAppExports(
      workspace.scope.get(DocsService),
      files
    );
    for (const result of results) {
      if (result.created) {
        workspace.scope
          .get(JournalService)
          .addToTodayJournal(result.docId)
          .catch(console.error);
      }
      notify.success({
        title: result.title,
        message: result.created
          ? I18n['com.notesgraph.import.whatsapp.imported']({
              count: result.added,
            })
          : result.added
            ? I18n['com.notesgraph.import.whatsapp.added']({
                count: result.added,
              })
            : I18n['com.notesgraph.import.whatsapp.up-to-date'](),
      });
    }
    if (results[0]) {
      workspace.scope
        .get(WorkbenchService)
        .workbench.openDoc({ docId: results[0].docId, fromTab: 'true' });
    }
  } catch (err) {
    console.error('Failed to import the shared WhatsApp chat', err);
    notify.error({
      title: I18n['com.notesgraph.import.whatsapp.failed'](),
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    notify.dismiss(progressToast);
  }
}

// Receive content shared into the app from the OS share sheet ("Share to
// NotesGraph"). Native passes a `{ text?, title?, images?, files? }` payload
// (title comes from EXTRA_SUBJECT, e.g. the article title on Google Feed
// shares); we create a note (bookmark for URLs, paragraph otherwise, then the
// images) in the current workspace and open it. Shared files that are a
// WhatsApp chat export go to its chat note instead; another shared .txt
// becomes a note of its text. Returns false when no workspace is available yet
// (signed-out cold start, mid-login) so the caller can park the payload
// instead of losing it.
async function handleSharedContent(payload: SharePayload): Promise<boolean> {
  let text = payload?.text ?? '';
  if (!text && !payload?.images?.length && !payload?.files?.length) {
    return true;
  }
  const globalContextService = frameworkProvider.get(GlobalContextService);
  const currentWorkspaceId =
    globalContextService.globalContext.workspaceId.get();
  const workspacesService = frameworkProvider.get(WorkspacesService);
  const workspaceRef = currentWorkspaceId
    ? workspacesService.openByWorkspaceId(currentWorkspaceId)
    : null;
  if (!workspaceRef) {
    return false;
  }
  const { workspace, dispose: disposeWorkspace } = workspaceRef;
  try {
    const files = await readSharedFiles(payload.files);
    if (files.length && (await isWhatsAppExportShare(files))) {
      await importSharedChat(workspace, files);
      return true;
    }
    if (!text) {
      const textFile = files.find(file => file.type.startsWith('text/'));
      text = textFile ? (await textFile.text()).trim() : '';
    }
    const images = await readSharedImages(payload.images);
    if (!text && !images.length) {
      return true;
    }
    const docsService = workspace.scope.get(DocsService);
    const docId = await docsService.createDocFromSharedText(
      text,
      payload?.title,
      images
    );
    workspace.scope
      .get(JournalService)
      .addToTodayJournal(docId)
      .catch(console.error);
    workspace.scope
      .get(WorkbenchService)
      .workbench.openDoc({ docId, fromTab: 'true' });
  } finally {
    disposeWorkspace();
  }
  return true;
}

// A share that arrives before any workspace exists (not logged in / app still
// booting) is parked here and created as soon as a workspace appears — which
// includes "after the user signs in", even across an app restart triggered by
// the login flow.
const PENDING_SHARE_KEY = 'notesgraph:pendingShare';
const PENDING_SHARE_RETRY_MS = 2000;
const PENDING_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
let pendingShareTimer: ReturnType<typeof setInterval> | null = null;

function drainPendingShare() {
  if (pendingShareTimer) return;
  pendingShareTimer = setInterval(() => {
    let stored: (SharePayload & { at?: number }) | null = null;
    try {
      const raw = localStorage.getItem(PENDING_SHARE_KEY);
      stored = raw ? JSON.parse(raw) : null;
    } catch {
      stored = null;
    }
    if (
      !(stored?.text || stored?.images?.length || stored?.files?.length) ||
      Date.now() - (stored.at ?? 0) > PENDING_SHARE_TTL_MS
    ) {
      localStorage.removeItem(PENDING_SHARE_KEY);
      if (pendingShareTimer) {
        clearInterval(pendingShareTimer);
        pendingShareTimer = null;
      }
      return;
    }
    handleSharedContent(stored)
      .then(created => {
        if (created) {
          localStorage.removeItem(PENDING_SHARE_KEY);
          if (pendingShareTimer) {
            clearInterval(pendingShareTimer);
            pendingShareTimer = null;
          }
        }
      })
      .catch(err => {
        console.error('Failed to create pending shared note', err);
      });
  }, PENDING_SHARE_RETRY_MS);
}

(window as any).notesgraphReceiveShare = (payload: SharePayload) => {
  handleSharedContent(payload)
    .then(created => {
      if (!created) {
        localStorage.setItem(
          PENDING_SHARE_KEY,
          JSON.stringify({ ...payload, at: Date.now() })
        );
        drainPendingShare();
      }
    })
    .catch(err => {
      console.error('Failed to handle shared content', err);
    });
};

// A pending share may be left over from a previous run (e.g. the login flow
// restarted the activity before a workspace existed) — resume draining it.
try {
  if (localStorage.getItem(PENDING_SHARE_KEY)) {
    drainPendingShare();
  }
} catch {
  // localStorage unavailable — nothing to resume
}
/**
 * Open what a tapped notification or home-screen widget is about: a finished
 * run's log on the Agents page, a monitor's block, the journal page for a
 * date, or capture mode. Native calls this until it returns true; false means
 * the app has no workspace open yet. Another workspace is opened by its URL,
 * which reloads into it.
 */
(window as any).notesgraphOpenFromNotification = (payload: {
  workspaceId?: string;
  docId?: string;
  blockId?: string;
  /** YYYY-MM-DD: that day's journal, or the page to start it from. */
  journal?: string;
  /** A finished run's job: its log on the Agents page, over the note. */
  jobId?: string;
  /** Capture mode, from the "NotesGraph Capture" launcher icon. */
  capture?: boolean;
}): boolean => {
  const globalContextService = frameworkProvider.get(GlobalContextService);
  const currentWorkspaceId =
    globalContextService.globalContext.workspaceId.get();
  if (!currentWorkspaceId) return false;
  const workspaceId = payload?.workspaceId || currentWorkspaceId;
  const docId = payload?.docId;
  // A page to open rather than a note: capture mode, a journal day, or a
  // finished run's log, which wins over the note it ran on.
  const pagePath = payload?.capture
    ? '/capture'
    : payload?.journal
      ? `/journals?date=${encodeURIComponent(payload.journal)}`
      : payload?.jobId
        ? `/agents?job=${encodeURIComponent(payload.jobId)}`
        : null;
  if (workspaceId !== currentWorkspaceId) {
    const blocks = payload?.blockId
      ? `?blockIds=${encodeURIComponent(payload.blockId)}`
      : '';
    window.location.href = pagePath
      ? `/workspace/${workspaceId}${pagePath}`
      : docId
        ? `/workspace/${workspaceId}/${docId}${blocks}`
        : `/workspace/${workspaceId}/agents`;
    return true;
  }
  const workspaceRef = frameworkProvider
    .get(WorkspacesService)
    .openByWorkspaceId(workspaceId);
  if (!workspaceRef) return false;
  const { workspace, dispose } = workspaceRef;
  try {
    const workbench = workspace.scope.get(WorkbenchService).workbench;
    if (pagePath) {
      workbench.open(pagePath);
    } else if (docId) {
      // A fresh refreshKey makes the editor jump again even when this note
      // is already open at this block, scrolled away since.
      workbench.openDoc({
        docId,
        ...(payload?.blockId
          ? {
              blockIds: [payload.blockId],
              refreshKey: 'notification-' + Date.now(),
            }
          : {}),
      });
    } else {
      workbench.open('/agents');
    }
  } finally {
    dispose();
  }
  return true;
};
(window as any).getCurrentI18nLocale = () => {
  return I18n.language;
};
(window as any).getCurrentWorkspaceId = () => {
  const globalContextService = frameworkProvider.get(GlobalContextService);
  return globalContextService.globalContext.workspaceId.get();
};
(window as any).getCurrentDocId = () => {
  const globalContextService = frameworkProvider.get(GlobalContextService);
  return globalContextService.globalContext.docId.get();
};
(window as any).getCurrentDocContentInMarkdown = async () => {
  const globalContextService = frameworkProvider.get(GlobalContextService);
  const currentWorkspaceId =
    globalContextService.globalContext.workspaceId.get();
  const currentDocId = globalContextService.globalContext.docId.get();
  const workspacesService = frameworkProvider.get(WorkspacesService);
  const workspaceRef = currentWorkspaceId
    ? workspacesService.openByWorkspaceId(currentWorkspaceId)
    : null;
  if (!workspaceRef) {
    return;
  }
  const { workspace, dispose: disposeWorkspace } = workspaceRef;

  const docsService = workspace.scope.get(DocsService);
  const docRef = currentDocId ? docsService.open(currentDocId) : null;
  if (!docRef) {
    return;
  }
  const { doc, release: disposeDoc } = docRef;

  try {
    const blockSuiteDoc = doc.blockSuiteDoc;

    const transformer = blockSuiteDoc.getTransformer([
      docLinkBaseURLMiddleware(blockSuiteDoc.workspace.id),
      titleMiddleware(blockSuiteDoc.workspace.meta.docMetas),
    ]);
    const snapshot = transformer.docToSnapshot(blockSuiteDoc);

    const container = new Container();
    getStoreManager()
      .config.init()
      .value.get('store')
      .forEach(ext => {
        ext.setup(container);
      });
    const provider = container.provider();

    const adapter = new MarkdownAdapter(transformer, provider);
    if (!snapshot) {
      return;
    }

    const markdownResult = await adapter.fromDocSnapshot({
      snapshot,
      assets: transformer.assetsManager,
    });
    return markdownResult.file;
  } finally {
    disposeDoc();
    disposeWorkspace();
  }
};

// setup application lifecycle events, and emit application start event
window.addEventListener('focus', () => {
  frameworkProvider.get(LifecycleService).applicationFocus();
});
frameworkProvider.get(LifecycleService).applicationStart();

const getErrorMessage = (error: unknown, fallback: string) => {
  if (typeof error === 'string' && error) {
    return error;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
};

const notifyAuthenticationError = (error: unknown, fallback: string) => {
  console.error(fallback, error);
  notify.error({
    title: I18n['com.notesgraph.auth.toast.title.failed'](),
    message: getErrorMessage(error, fallback),
  });
};

CapacitorApp.addListener('appUrlOpen', ({ url }) => {
  // try to close browser if it's open
  InAppBrowser.close().catch(e => console.error('Failed to close browser', e));

  const urlObj = new URL(url);

  if (urlObj.hostname === 'authentication') {
    const method = urlObj.searchParams.get('method');
    const payload = JSON.parse(urlObj.searchParams.get('payload') ?? 'false');
    const serverBaseUrl = urlObj.searchParams.get('server');

    if (
      !method ||
      (method !== 'magic-link' && method !== 'oauth') ||
      !payload
    ) {
      notifyAuthenticationError(
        new Error('Invalid authentication url'),
        'Invalid authentication url'
      );
      return;
    }

    let authService = frameworkProvider
      .get(DefaultServerService)
      .server.scope.get(AuthService);

    if (serverBaseUrl) {
      const serversService = frameworkProvider.get(ServersService);
      const server = serversService.getServerByBaseUrl(serverBaseUrl);
      if (!server) {
        notifyAuthenticationError(
          new Error(
            `Authentication callback server not found: ${serverBaseUrl}`
          ),
          'Authentication callback server not found'
        );
        return;
      }
      authService = server.scope.get(AuthService);
    }

    if (method === 'oauth') {
      authService
        .signInOauth(payload.code, payload.state, payload.provider)
        .catch(error =>
          notifyAuthenticationError(error, 'Failed to sign in with OAuth')
        );
    } else if (method === 'magic-link') {
      authService
        .signInMagicLink(payload.email, payload.token)
        .catch(error =>
          notifyAuthenticationError(error, 'Failed to sign in with magic link')
        );
    }
  }
}).catch(e => {
  notifyAuthenticationError(e, 'Failed to handle authentication callback');
});

const ThemeProvider = () => {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    StatusBar.setStyle({
      style:
        resolvedTheme === 'dark'
          ? Style.Dark
          : resolvedTheme === 'light'
            ? Style.Light
            : Style.Default,
    }).catch(console.error);
    NotesGraphTheme.onThemeChanged({
      darkMode: resolvedTheme === 'dark',
    }).catch(console.error);
  }, [resolvedTheme]);
  return null;
};

export function App() {
  return (
    <Suspense>
      <FrameworkRoot framework={frameworkProvider}>
        <DebugConsole />
        <I18nProvider>
          <NotesGraphContext store={getCurrentStore()}>
            <ThemeProvider />
            <ModalConfigProvider>
              <RouterProvider
                fallbackElement={<AppFallback />}
                router={router}
                future={future}
              />
            </ModalConfigProvider>
          </NotesGraphContext>
        </I18nProvider>
      </FrameworkRoot>
    </Suspense>
  );
}

function createStoreManagerClient() {
  const worker = new Worker(getWorkerUrl('nbstore'));
  const { port1: nativeDBApiChannelServer, port2: nativeDBApiChannelClient } =
    new MessageChannel();
  AsyncCall<typeof NbStoreNativeDBApis>(NbStoreNativeDBApis, {
    channel: {
      on(listener) {
        const f = (e: MessageEvent<any>) => {
          listener(e.data);
        };
        nativeDBApiChannelServer.addEventListener('message', f);
        return () => {
          nativeDBApiChannelServer.removeEventListener('message', f);
        };
      },
      send(data) {
        nativeDBApiChannelServer.postMessage(data);
      },
    },
    log: false,
  });
  nativeDBApiChannelServer.start();
  worker.postMessage(
    {
      type: 'native-db-api-channel',
      port: nativeDBApiChannelClient,
    },
    [nativeDBApiChannelClient]
  );

  const { port1: authTokenChannelServer, port2: authTokenChannelClient } =
    new MessageChannel();
  authTokenChannelServer.addEventListener('message', event => {
    const { id, endpoint, write } = event.data as {
      id?: string;
      endpoint?: string;
      write?: string;
    };
    if (!id || !endpoint) return;
    if (write !== undefined) {
      const written = () =>
        authTokenChannelServer.postMessage({ id, written: true });
      writeEndpointToken(endpoint, write).then(written, written);
      return;
    }
    readEndpointToken(endpoint)
      .then(token => authTokenChannelServer.postMessage({ id, token }))
      .catch(() => authTokenChannelServer.postMessage({ id, token: null }));
  });
  authTokenChannelServer.start();
  worker.postMessage(
    { type: 'native-auth-token-channel', port: authTokenChannelClient },
    [authTokenChannelClient]
  );
  return new StoreManagerClient(new OpClient(worker));
}
