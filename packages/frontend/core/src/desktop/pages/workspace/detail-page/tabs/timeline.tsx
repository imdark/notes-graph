import type { BlockModel, Store } from '@blocksuite/notesgraph/store';
import { useGuard } from '@notesgraph/core/components/guard';
import { DocService, DocsService } from '@notesgraph/core/modules/doc';
import { DocDisplayMetaService } from '@notesgraph/core/modules/doc-display-meta';
import {
  DocsSearchService,
  type MentionBlock,
} from '@notesgraph/core/modules/docs-search';
import { JournalService } from '@notesgraph/core/modules/journal';
import { WorkbenchLink } from '@notesgraph/core/modules/workbench';
import { i18nTime, useI18n } from '@notesgraph/i18n';
import { LiveData, useLiveData, useService } from '@notesgraph/infra';
import { useEffect, useMemo, useState } from 'react';
import { catchError, debounceTime, of } from 'rxjs';

import * as styles from './timeline.css';
import {
  buildTimeline,
  groupByDay,
  isEarlierLine,
  mentionText,
  type TimelineEntry,
  type TimelineLine,
  type TimelineMention,
} from './timeline.utils';

type TitleOf = (docId: string) => string | undefined;

const dayText = (date: string) =>
  i18nTime(date, { absolute: { accuracy: 'day' } });

/** The note's text lines in order, each with the "earlier: …" lines under it. */
function readLines(store: Store, titleOf: TitleOf): TimelineLine[] {
  const lines: TimelineLine[] = [];
  const textOf = (model: BlockModel) =>
    (model.text?.toDelta() ?? [])
      .map(({ insert, attributes }) => {
        const reference = (
          attributes as { reference?: { pageId: string; title?: string } }
        )?.reference;
        return reference
          ? reference.title || titleOf(reference.pageId) || insert
          : insert;
      })
      .join('');
  const visit = (
    model: BlockModel,
    mode: 'page' | 'edgeless',
    parent?: TimelineLine
  ) => {
    if (model.flavour === 'notesgraph:note') {
      const { displayMode } = model.props as { displayMode?: string };
      mode = displayMode === 'edgeless' ? 'edgeless' : 'page';
    }
    let line: TimelineLine | undefined;
    if (
      model.flavour === 'notesgraph:paragraph' ||
      model.flavour === 'notesgraph:list'
    ) {
      const text = textOf(model);
      if (parent && isEarlierLine(text)) {
        parent.earlier.push({ blockId: model.id, text });
      } else {
        line = { docId: store.id, blockId: model.id, mode, text, earlier: [] };
        lines.push(line);
      }
    }
    for (const child of model.children) visit(child, mode, line);
  };
  if (store.root) visit(store.root, 'page');
  return lines;
}

/** Where a mention opens: a row's table, or the frame of a canvas note. */
function targetBlock(mention: MentionBlock): string {
  if (
    mention.parentFlavour === 'notesgraph:database' &&
    mention.parentBlockId
  ) {
    return mention.parentBlockId;
  }
  if (mention.displayMode === 'edgeless' && mention.noteBlockId) {
    return mention.noteBlockId;
  }
  return mention.blockId;
}

export const EditorTimelinePanel = () => {
  const t = useI18n();
  const { doc } = useService(DocService);
  const docsService = useService(DocsService);
  const docsSearchService = useService(DocsSearchService);
  const journalService = useService(JournalService);

  const docs = useLiveData(docsService.list.docsMap$);

  const store = doc.blockSuiteDoc;
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const subscription = store.slots.blockUpdated
      .pipe(debounceTime(300))
      .subscribe(() => setVersion(v => v + 1));
    return () => subscription.unsubscribe();
  }, [store]);

  const found = useLiveData(
    useMemo(
      () =>
        LiveData.from(
          docsSearchService.watchMentionsOf(doc.id).pipe(
            catchError(error => {
              console.error('Failed to read the mentions of a note', error);
              return of('failed' as const);
            })
          ),
          undefined
        ),
      [docsSearchService, doc.id]
    )
  );

  const days = useMemo(() => {
    const titleOf: TitleOf = id => docs.get(id)?.title$.value;
    const mentions = typeof found === 'object' ? found.mentions : [];
    return groupByDay(
      buildTimeline(
        version >= 0 ? readLines(store, titleOf) : [],
        mentions.flatMap((mention): TimelineMention[] => {
          const record = docs.get(mention.docId);
          if (!record || record.trash$.value) return [];
          return [
            {
              docId: mention.docId,
              blockId: targetBlock(mention),
              mode: mention.displayMode === 'edgeless' ? 'edgeless' : 'page',
              text:
                mention.flavour === 'notesgraph:database'
                  ? (mention.databaseName ?? '')
                  : mentionText(
                      mention.content,
                      mention.markdownPreview,
                      titleOf
                    ),
              earlier: mention.earlier,
              journalDate: journalService.journalDate$(mention.docId).value,
              writtenAt: mention.createdAt,
              noteCreatedAt: record.createdAt$.value,
            },
          ];
        })
      )
    );
  }, [docs, found, journalService, store, version]);

  const partial =
    typeof found === 'object' && found.mentions.length < found.total;

  return (
    <div className={styles.root} data-testid="note-timeline">
      {days.length ? (
        <ol className={styles.days}>
          {days.map(day => (
            <li key={day.date} className={styles.day}>
              <h3 className={styles.date}>
                <time dateTime={day.date}>{dayText(day.date)}</time>
              </h3>
              <ul className={styles.entries}>
                {day.entries.map(entry => (
                  <li key={entry.key}>
                    <Entry entry={entry} fromHere={entry.docId === doc.id} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      ) : null}
      {found === undefined ? (
        <p className={styles.note}>{t['com.notesgraph.timeline.loading']()}</p>
      ) : found === 'failed' ? (
        <p className={styles.note} role="alert">
          {t['com.notesgraph.timeline.failed']()}
        </p>
      ) : partial ? (
        <p className={styles.note}>
          {t['com.notesgraph.timeline.partial']({
            shown: String(found.mentions.length),
            total: String(found.total),
          })}
        </p>
      ) : !days.length ? (
        <div data-testid="note-timeline-empty">
          <p className={styles.note}>{t['com.notesgraph.timeline.empty']()}</p>
          <p className={styles.note}>
            {t['com.notesgraph.timeline.empty.hint']()}
          </p>
        </div>
      ) : null}
    </div>
  );
};

const Entry = ({
  entry,
  fromHere,
}: {
  entry: TimelineEntry;
  fromHere: boolean;
}) => {
  const t = useI18n();
  const canRead = useGuard('Doc_Read', entry.docId);
  const title = useLiveData(
    useService(DocDisplayMetaService).title$(entry.docId)
  );

  if (!canRead) {
    return (
      <div className={styles.entry}>
        <div className={styles.detail}>
          {t['com.notesgraph.share-menu.option.permission.no-access']()}
        </div>
      </div>
    );
  }

  const details = [
    entry.kind === 'earlier'
      ? entry.before
        ? t['com.notesgraph.timeline.earlier-before']({
            date: dayText(entry.date),
          })
        : t['com.notesgraph.timeline.earlier']()
      : null,
    entry.current
      ? t['com.notesgraph.timeline.now']({ value: entry.current })
      : null,
    entry.seen
      ? t['com.notesgraph.timeline.seen']({ times: String(entry.seen) })
      : null,
    // A bare link has the note's title as its text.
    !fromHere && entry.text
      ? t['com.notesgraph.timeline.from']({ title })
      : null,
    entry.dateSource === 'note'
      ? t['com.notesgraph.timeline.note-date']()
      : null,
  ].filter(detail => detail !== null);

  return (
    <WorkbenchLink
      to={{
        pathname: `/${entry.docId}`,
        search: `?${new URLSearchParams({
          mode: entry.mode,
          blockIds: entry.blockId,
        })}`,
      }}
      className={styles.entry}
      data-testid="note-timeline-entry"
      data-kind={entry.kind}
    >
      <div className={styles.text}>{entry.text || title}</div>
      {details.map(detail => (
        <div key={detail} className={styles.detail}>
          {detail}
        </div>
      ))}
    </WorkbenchLink>
  );
};
