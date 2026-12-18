import type { DocMode } from '@blocksuite/notesgraph/model';

import type { Agent, AgentScope } from '../agents';
import type { WorkspaceMetadata } from '../workspace';

export type SettingTab =
  | 'shortcuts'
  | 'notifications'
  | 'appearance'
  | 'about'
  | 'plans'
  | 'billing'
  | 'backup' // electron only
  | 'experimental-features'
  | 'editor'
  | 'account'
  | 'meetings'
  | 'plugins'
  | `workspace:${'preference' | 'properties' | 'members' | 'storage' | 'billing' | 'integrations' | 'embedding' | 'byok' | 'search' | 'agents' | 'skills' | 'folder-sync'}`
  /**
   * A settings page contributed by a plugin via `ui.addSettingsPage`. Open
   * ended by nature — the id is the plugin's own, so these cannot be
   * enumerated here the way the built-in tabs are.
   */
  | `plugin:${string}`;

export type GLOBAL_DIALOG_SCHEMA = {
  'create-workspace': (props: { serverId?: string }) => {
    metadata: WorkspaceMetadata;
    defaultDocId?: string;
  };
  'import-workspace': () => {
    workspace: WorkspaceMetadata;
  };
  'import-template': (props: {
    templateName: string;
    templateMode: DocMode;
    snapshotUrl: string;
  }) => void;
  'sign-in': (props: { server?: string; step?: string }) => void;
  'change-password': (props: {
    server?: string;
    hasPassword?: boolean;
  }) => void;
  'verify-email': (props: { server?: string; changeEmail?: boolean }) => void;
  'enable-cloud': (props: {
    workspaceId: string;
    openPageId?: string;
    serverId?: string;
  }) => boolean;
  'deleted-account': () => void;
  'uppy-upload': (props: {
    /** Base url of the backend server this workspace/account talks to. */
    serverBaseUrl: string;
    /** From `serverConfig.companionUrl`; omit/null disables remote sources. */
    companionUrl?: string | null;
    accept?: string;
    multiple?: boolean;
  }) => File[];
};

export type WORKSPACE_DIALOG_SCHEMA = {
  setting: (props: { activeTab?: SettingTab; scrollAnchor?: string }) => void;
  'doc-info': (props: { docId: string }) => void;
  'doc-selector': (props: {
    init: string[];
    onBeforeConfirm?: (ids: string[], cb: () => void) => void;
  }) => string[];
  'collection-selector': (props: {
    init: string[];
    onBeforeConfirm?: (ids: string[], cb: () => void) => void;
  }) => string[];
  'collection-editor': (props: {
    collectionId: string;
    mode?: 'page' | 'rule';
  }) => void;
  'tag-selector': (props: {
    init: string[];
    onBeforeConfirm?: (ids: string[], cb: () => void) => void;
  }) => string[];
  'date-selector': (props: {
    position?: [number, number, number, number]; // [x, y, width, height]
    onSelect?: (date?: string) => void;
  }) => string;
  'block-schedule': (props: {
    docId: string;
    blockId: string;
    text: string;
    position?: [number, number, number, number]; // [x, y, width, height]
  }) => void;
  /** Make or change the monitor that keeps a block up to date. */
  'monitor-editor': (props: {
    docId: string;
    blockId: string;
    /** The block's text, to suggest a name. */
    text?: string;
    /** Edit this monitor instead of making a new one. */
    monitorId?: string;
  }) => void;
  /**
   * A monitor's view, from its block chip: its setup, run logs, readings
   * chart, and a chat to ask about the results.
   */
  'monitor-view': (props: { monitorId: string }) => void;
  /** The agent runs that worked on a block, from its runs chip. */
  'agent-block-runs': (props: {
    runIds: string[];
    position?: [number, number, number, number]; // [x, y, width, height]
  }) => void;
  /** Create an agent; resolves to the new agent, or nothing if cancelled. */
  'agent-editor': (props: { scope?: AgentScope }) => Agent;
  import: () => {
    docIds: string[];
    entryId?: string;
    isWorkspaceFile?: boolean;
  };
  'project-members': (props: { projectId: string }) => void;
  'add-to-project': (props: { docId: string }) => void;
  'convert-to-project': (props: { docId: string }) => void;
  'link-visibility-confirm': (props: {
    sourceDocId: string;
    targetDocId: string;
  }) => void;
};
