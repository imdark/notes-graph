import { DefaultServerService } from '@notesgraph/core/modules/cloud';
import { isDemoMode } from '@notesgraph/core/modules/demo-mode';
import { DesktopApiService } from '@notesgraph/core/modules/desktop-api';
import { WorkspacesService } from '@notesgraph/core/modules/workspace';
import { openDemoWorkspace } from '@notesgraph/core/utils/demo-workspace';
import {
  buildShowcaseWorkspace,
  createFirstAppData,
} from '@notesgraph/core/utils/first-app-data';
import { ServerFeature } from '@notesgraph/graphql';
import { useLiveData, useService, useServiceOptional } from '@notesgraph/infra';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';

import {
  RouteLogic,
  useNavigateHelper,
} from '../../../components/hooks/use-navigate-helper';
import { WorkspaceNavigator } from '../../../components/workspace-selector';
import { AuthService } from '../../../modules/cloud';
import { AppContainer } from '../../components/app-container';

/**
 * index page
 *
 * query string:
 * - initCloud: boolean, if true, when user is logged in, create a cloud workspace
 * - demo: '1' opens the local "Demo" workspace (made and seeded on first use)
 *   in demo mode, for recording the app
 */
export const Component = ({
  defaultIndexRoute = 'all',
  children,
  fallback,
}: {
  defaultIndexRoute?: string;
  children?: ReactNode;
  fallback?: ReactNode;
}) => {
  // navigating and creating may be slow, to avoid flickering, we show workspace fallback
  const [navigating, setNavigating] = useState(true);
  const [creating, setCreating] = useState(false);
  const authService = useService(AuthService);
  const defaultServerService = useService(DefaultServerService);

  const loggedIn = useLiveData(
    authService.session.status$.map(s => s === 'authenticated')
  );
  const enableLocalWorkspace =
    useLiveData(
      defaultServerService.server.config$.selector(
        c =>
          c.features.includes(ServerFeature.LocalWorkspace) ||
          BUILD_CONFIG.isNative
      )
    ) ?? true;

  const workspacesService = useService(WorkspacesService);
  const list = useLiveData(workspacesService.list.workspaces$);
  const listIsLoading = useLiveData(workspacesService.list.isRevalidating$);

  const { openPage, jumpToPage, jumpToSignIn } = useNavigateHelper();
  const [searchParams] = useSearchParams();
  // isDemoMode is off when the feature flag is
  const demoRequested = searchParams.get('demo') === '1' && isDemoMode();

  const createOnceRef = useRef(false);

  const createCloudWorkspace = useCallback(() => {
    if (createOnceRef.current) return;
    createOnceRef.current = true;
    // TODO: support selfhosted
    buildShowcaseWorkspace(
      workspacesService,
      'notesgraph-cloud',
      'NotesGraph Cloud'
    )
      .then(({ meta, defaultDocId }) => {
        if (defaultDocId) {
          jumpToPage(meta.id, defaultDocId);
        } else {
          openPage(meta.id, defaultIndexRoute);
        }
      })
      .catch(err => console.error('Failed to create cloud workspace', err));
  }, [defaultIndexRoute, jumpToPage, openPage, workspacesService]);

  const openDemoOnceRef = useRef(false);

  const openDemo = useCallback(() => {
    if (openDemoOnceRef.current) return;
    openDemoOnceRef.current = true;
    openDemoWorkspace(workspacesService)
      .then(({ meta, defaultDocId }) => jumpToPage(meta.id, defaultDocId))
      .catch(err => {
        console.error('Failed to open the demo workspace', err);
        setNavigating(false);
      });
  }, [jumpToPage, workspacesService]);

  useLayoutEffect(() => {
    if (!navigating) {
      return;
    }

    if (listIsLoading) {
      return;
    }

    // a local workspace, so it needs no sign-in
    if (demoRequested) {
      openDemo();
      return;
    }

    if (!enableLocalWorkspace && !loggedIn) {
      localStorage.removeItem('last_workspace_id');
      jumpToSignIn();
      return;
    }

    // check is user logged in && has cloud workspace
    if (searchParams.get('initCloud') === 'true') {
      if (loggedIn) {
        if (list.every(w => w.flavour !== 'notesgraph-cloud')) {
          createCloudWorkspace();
          return;
        }

        // open first cloud workspace, preferring an initialized one — an
        // uninitialized workspace has no root doc on the server yet, so opening
        // it 404s and hangs (see the normal path below).
        const openWorkspace =
          list.find(
            w => w.flavour === 'notesgraph-cloud' && w.initialized !== false
          ) ??
          list.find(w => w.flavour === 'notesgraph-cloud') ??
          list[0];
        openPage(openWorkspace.id, defaultIndexRoute);
      } else {
        return;
      }
    } else {
      if (list.length === 0) {
        setNavigating(false);
        return;
      }
      // open last workspace. Skip explicitly-uninitialized workspaces: a cloud
      // workspace that was never initialized has no root doc on the server, so
      // auto-opening it 404s and hangs, stranding the user before their real
      // (initialized) workspace ever loads. `initialized` is undefined for
      // local workspaces, which are always openable.
      const isOpenable = (w: (typeof list)[number]) => w.initialized !== false;
      const lastId = localStorage.getItem('last_workspace_id');
      const lastWorkspace = list.find(w => w.id === lastId && isOpenable(w));
      const openWorkspace = lastWorkspace ?? list.find(isOpenable) ?? list[0];
      openPage(openWorkspace.id, defaultIndexRoute, RouteLogic.REPLACE);
    }
  }, [
    enableLocalWorkspace,
    createCloudWorkspace,
    demoRequested,
    openDemo,
    list,
    openPage,
    searchParams,
    jumpToSignIn,
    listIsLoading,
    loggedIn,
    navigating,
    defaultIndexRoute,
  ]);

  const desktopApi = useServiceOptional(DesktopApiService);

  useEffect(() => {
    desktopApi?.handler.ui.pingAppLayoutReady().catch(console.error);
  }, [desktopApi]);

  useEffect(() => {
    if (
      listIsLoading ||
      list.length > 0 ||
      !enableLocalWorkspace ||
      // the demo workspace stands in for the first one
      demoRequested
    ) {
      return;
    }

    createFirstAppData(workspacesService)
      .then(createdWorkspace => {
        if (createdWorkspace) {
          if (createdWorkspace.defaultPageId) {
            jumpToPage(
              createdWorkspace.meta.id,
              createdWorkspace.defaultPageId
            );
          } else {
            openPage(createdWorkspace.meta.id, 'all');
          }
        }
      })
      .catch(err => {
        console.error('Failed to create first app data', err);
      })
      .finally(() => {
        setCreating(false);
      });
  }, [
    jumpToPage,
    jumpToSignIn,
    openPage,
    workspacesService,
    loggedIn,
    listIsLoading,
    list,
    enableLocalWorkspace,
    demoRequested,
  ]);

  if (navigating || creating) {
    return fallback ?? <AppContainer fallback />;
  }

  // TODO(@eyhn): We need a no workspace page
  return (
    children ?? (
      <div
        style={{
          position: 'fixed',
          left: 'calc(50% - 150px)',
          top: '50%',
        }}
      >
        <WorkspaceNavigator
          open={true}
          menuContentOptions={{
            forceMount: true,
          }}
        />
      </div>
    )
  );
};
