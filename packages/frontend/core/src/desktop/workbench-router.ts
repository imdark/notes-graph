import type { RouteObject } from 'react-router-dom';

export const workbenchRoutes = [
  {
    path: '/chat',
    lazy: () => import('./pages/workspace/chat/index'),
  },
  {
    path: '/all',
    lazy: () => import('./pages/workspace/all-page/all-page'),
  },
  {
    path: '/capture',
    lazy: () => import('./pages/workspace/capture/index'),
  },
  {
    path: '/graph',
    lazy: () => import('./pages/workspace/graph/index'),
  },
  {
    path: '/discover',
    lazy: () => import('./pages/workspace/discover/index'),
  },
  {
    path: '/duplicates',
    lazy: () => import('./pages/workspace/duplicates/index'),
  },
  {
    path: '/agents',
    lazy: () => import('./pages/workspace/agents/index'),
  },
  {
    path: '/deployments',
    lazy: () => import('./pages/workspace/deployments/index'),
  },
  {
    path: '/specs/*',
    lazy: () => import('./pages/workspace/specs/index'),
  },
  {
    path: '/feature-flags',
    lazy: () => import('./pages/workspace/feature-flags/index'),
  },
  {
    path: '/monitoring',
    lazy: () => import('./pages/workspace/monitoring/index'),
  },
  {
    path: '/secrets',
    lazy: () => import('./pages/workspace/secrets/index'),
  },
  {
    path: '/automations',
    lazy: () => import('./pages/workspace/automations/index'),
  },
  {
    path: '/collection',
    lazy: () => import('./pages/workspace/all-collection'),
  },
  {
    path: '/collection/:collectionId',
    lazy: () => import('./pages/workspace/collection/index'),
  },
  {
    path: '/tag',
    lazy: () => import('./pages/workspace/all-tag'),
  },
  {
    path: '/tag/:tagId',
    lazy: () => import('./pages/workspace/tag'),
  },
  {
    path: '/trash',
    lazy: () => import('./pages/workspace/trash-page'),
  },
  {
    path: '/:pageId',
    lazy: () => import('./pages/workspace/detail-page/detail-page'),
  },
  {
    path: '/:pageId/attachments/:attachmentId',
    lazy: () => import('./pages/workspace/attachment/index'),
  },
  {
    path: '/journals',
    lazy: () => import('./pages/workspace/journals'),
  },
  {
    path: '/settings',
    lazy: () => import('./pages/workspace/settings'),
  },
  {
    path: '*',
    lazy: () => import('./pages/404'),
  },
] satisfies RouteObject[];
