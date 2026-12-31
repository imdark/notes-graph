import { ArrowLeftSmallIcon } from '@blocksuite/icons/rc';
import { Button, Input } from '@notesgraph/component';
import { EditorLoading } from '@notesgraph/component/page-detail-skeleton';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import {
  matchSpecs,
  type Spec,
  specBody,
  SpecsService,
  type SpecSummary,
  specTitle,
} from '@notesgraph/core/modules/specs';
import { WorkbenchLink } from '@notesgraph/core/modules/workbench';
import { useLiveData, useService } from '@notesgraph/infra';
import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import { SpecNote } from './spec-note';
import * as styles from './styles.css';

const README = 'readme';

const SpecLink = ({
  id,
  title,
  hint,
  current,
}: {
  id: string;
  title: string;
  hint?: string;
  current: boolean;
}) => (
  <WorkbenchLink
    to={`/specs/${id}`}
    className={styles.link}
    title={hint}
    aria-current={current ? 'page' : undefined}
    data-testid={`spec-link-${id}`}
  >
    {title}
  </WorkbenchLink>
);

/** Reads one spec's text and shows it. */
const SpecContent = ({ summary }: { summary: SpecSummary }) => {
  const service = useService(SpecsService);
  const [spec, setSpec] = useState<Spec | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    service.spec(summary).then(
      spec => {
        if (!cancelled) setSpec(spec);
      },
      err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [service, summary, attempt]);

  if (error) {
    return (
      <div className={styles.message} role="alert">
        Couldn&apos;t load this spec. {error}
        <Button onClick={() => setAttempt(n => n + 1)}>Try again</Button>
      </div>
    );
  }
  if (!spec) return <EditorLoading />;
  return (
    <SpecNote title={specTitle(spec.name)} markdown={specBody(spec.markdown)} />
  );
};

/**
 * The specs of the release the server runs: a list by area, and the open one
 * as a read-only note. On a narrow screen, one or the other.
 */
export const SpecsView = () => {
  const enabled = useLiveData(
    useService(FeatureFlagService).flags.enable_specs_page.$
  );
  const service = useService(SpecsService);
  const catalog = useLiveData(service.catalog$);
  const error = useLiveData(service.error$);
  const opened = useParams()['*'] ?? '';
  const [query, setQuery] = useState('');
  const noteRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    service.refresh().catch(console.error);
  }, [service]);
  useEffect(() => {
    if (enabled && service.hasServer) refresh();
  }, [enabled, refresh, service]);
  useEffect(() => {
    noteRef.current?.scrollTo(0, 0);
  }, [opened]);

  const areas = useMemo(() => {
    const byArea = new Map<string, SpecSummary[]>();
    for (const spec of matchSpecs(catalog?.specs ?? [], query)) {
      byArea.set(spec.area, [...(byArea.get(spec.area) ?? []), spec]);
    }
    return [...byArea];
  }, [catalog, query]);

  if (!enabled) {
    return (
      <div className={styles.message}>
        The Specs page is turned off in Settings, under Experimental features.
      </div>
    );
  }
  if (!service.hasServer) {
    return (
      <div className={styles.message}>
        This workspace is local. Open one that syncs with a server to see the
        specs of its release.
      </div>
    );
  }
  if (!catalog) {
    return error ? (
      <div className={styles.message} role="alert">
        Couldn&apos;t load the specs. {error}
        <Button onClick={refresh}>Try again</Button>
      </div>
    ) : (
      <EditorLoading />
    );
  }
  if (catalog.specs.length === 0) {
    return (
      <div className={styles.message} data-testid="specs-empty">
        The running release has no specs. They appear here once a release
        includes files under openspec/specs.
      </div>
    );
  }

  const current = catalog.specs.find(spec => spec.id === opened);
  const showReadme =
    catalog.readme !== null && (opened === '' || opened === README);

  return (
    <div className={styles.root} data-opened={opened ? '' : undefined}>
      <nav className={styles.list} aria-label="Specs">
        <Input
          className={styles.filter}
          value={query}
          onChange={setQuery}
          placeholder="Filter specs"
          aria-label="Filter specs"
          data-testid="specs-filter"
        />
        {catalog.readme !== null && !query.trim() ? (
          <SpecLink
            id={README}
            title="About these specs"
            current={showReadme}
          />
        ) : null}
        {areas.map(([area, specs]) => (
          <section key={area} className={styles.area}>
            <h2 className={styles.areaTitle}>{specTitle(area)}</h2>
            {specs.map(spec => (
              <SpecLink
                key={spec.id}
                id={spec.id}
                title={specTitle(spec.name)}
                hint={spec.purpose}
                current={spec === current}
              />
            ))}
          </section>
        ))}
        {areas.length === 0 ? (
          <div className={styles.quiet}>No spec matches “{query.trim()}”.</div>
        ) : null}
        <div className={styles.quiet} data-testid="specs-release">
          {catalog.specs.length} specs, from release{' '}
          {catalog.commit.slice(0, 7)}
        </div>
      </nav>
      <div
        ref={noteRef}
        className={clsx('notesgraph-page-viewport', styles.viewport)}
      >
        <WorkbenchLink to="/specs" className={styles.back}>
          <ArrowLeftSmallIcon /> All specs
        </WorkbenchLink>
        {current ? (
          <SpecContent key={current.id} summary={current} />
        ) : showReadme ? (
          <SpecNote
            title="About these specs"
            markdown={specBody(catalog.readme ?? '')}
          />
        ) : (
          <div className={styles.message}>
            {opened
              ? `This release has no spec “${opened}”.`
              : 'Choose a spec from the list.'}
          </div>
        )}
      </div>
    </div>
  );
};
