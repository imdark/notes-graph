import { Button, notify } from '@notesgraph/component';
import {
  type VirtualView,
  VirtualViewsService,
  WEB_SEARCH_VIEW_TYPE,
  webSearchQuery,
} from '@notesgraph/core/modules/virtual-views';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useMemo, useState } from 'react';

import * as styles from './discover.css';

/**
 * Which topics get their news from a saved web search instead of Google News.
 * Switching one on saves the search as a virtual view, so it also shows in
 * the sidebar; switching it off deletes that view.
 */
export const WebSearchRow = ({
  topics,
  views,
}: {
  topics: string[];
  views: VirtualView[];
}) => {
  const t = useI18n();
  const virtualViewsService = useService(VirtualViewsService);
  const crawling = useLiveData(virtualViewsService.crawling$);
  const [open, setOpen] = useState(false);

  const viewByTopic = useMemo(
    () =>
      new Map(
        views.map(view => [webSearchQuery(view.config).toLowerCase(), view])
      ),
    [views]
  );
  const viewOf = (topic: string) => viewByTopic.get(topic.toLowerCase());

  const toggle = useCallback(
    (topic: string, view: VirtualView | undefined) => {
      if (view) {
        virtualViewsService.deleteView(view.id);
        return;
      }
      virtualViewsService
        .addView(WEB_SEARCH_VIEW_TYPE, topic)
        .catch((error: unknown) =>
          notify.error({
            title: t['com.notesgraph.discover.webSearch.failed'](),
            message: error instanceof Error ? error.message : undefined,
          })
        );
    },
    [t, virtualViewsService]
  );

  const searching = views.some(view => crawling.has(view.id));
  const error = views.find(view => view.lastError)?.lastError;

  return (
    <div className={styles.interests} data-testid="discover-web-search">
      <div className={styles.interestsBar}>
        <Button
          variant="plain"
          size="default"
          aria-expanded={open}
          onClick={() => setOpen(prev => !prev)}
          data-testid="discover-web-search-toggle"
        >
          {t['com.notesgraph.discover.webSearch.summary']({
            count: String(topics.filter(viewOf).length),
            total: String(topics.length),
          })}
          <span aria-hidden="true">{open ? ' ▾' : ' ▸'}</span>
        </Button>
        {searching ? (
          <span role="status">
            {t['com.notesgraph.discover.webSearch.searching']()}
          </span>
        ) : null}
      </div>
      {open ? (
        <>
          <div>{t['com.notesgraph.discover.webSearch.description']()}</div>
          <div className={styles.interestsGroup}>
            {topics.map(topic => {
              const view = viewOf(topic);
              return (
                <button
                  key={topic}
                  type="button"
                  className={styles.webTopic}
                  aria-pressed={!!view}
                  onClick={() => toggle(topic, view)}
                >
                  {topic}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      {error && !searching ? (
        <div role="alert" data-testid="discover-web-search-error">
          {t['com.notesgraph.discover.webSearch.failed']()}: {error}
        </div>
      ) : null}
    </div>
  );
};
