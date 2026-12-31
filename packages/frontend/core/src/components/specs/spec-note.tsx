import type { RootBlockModel } from '@blocksuite/notesgraph/model';
import type { Store } from '@blocksuite/notesgraph/store';
import { useConfirmModal, useLitPortalFactory } from '@notesgraph/component';
import { EditorLoading } from '@notesgraph/component/page-detail-skeleton';
import { LitDocEditor, LitDocTitle } from '@notesgraph/core/blocksuite/editors';
import { getViewManager } from '@notesgraph/core/blocksuite/manager/view';
import { markDownToDoc } from '@notesgraph/core/blocksuite/utils';
import { useFramework } from '@notesgraph/infra';
import { Fragment, useEffect, useMemo, useState } from 'react';

import * as styles from './styles.css';

/** The note editor's extensions, less those that need a note in the workspace. */
const useEditorSpecs = () => {
  const framework = useFramework();
  const confirmModal = useConfirmModal();
  const [reactToLit, portals] = useLitPortalFactory();
  const specs = useMemo(
    () =>
      getViewManager()
        .config.init()
        .foundation(framework)
        .editorView({ framework, reactToLit, confirmModal, scope: 'workspace' })
        .mobile(framework)
        .electron(framework)
        .linkPreview(framework)
        .codeBlockPreview(framework)
        .value.get(BUILD_CONFIG.isMobileEdition ? 'mobile-page' : 'page'),
    [framework, reactToLit, confirmModal]
  );
  return [specs, portals] as const;
};

/**
 * Markdown shown as a note is, with the note's own title and editor, but
 * read-only. Its doc is in memory only: nothing is added to the workspace.
 */
export const SpecNote = ({
  title,
  markdown,
}: {
  title: string;
  markdown: string;
}) => {
  const [doc, setDoc] = useState<Store | null>(null);
  const [failed, setFailed] = useState(false);
  const [editorSpecs, portals] = useEditorSpecs();

  useEffect(() => {
    let cancelled = false;
    let made: Store | null = null;
    const discard = () => made?.workspace.removeDoc(made.id);
    setDoc(null);
    setFailed(false);
    markDownToDoc(markdown)
      .then(store => {
        made = store;
        if (cancelled) {
          discard();
          return;
        }
        const root = store.root as RootBlockModel;
        root.props.title.clear();
        root.props.title.insert(title, 0);
        store.readonly = true;
        setDoc(store);
      })
      .catch(err => {
        console.error('Could not show the spec as a note', err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      discard();
    };
  }, [markdown, title]);

  if (failed) {
    return <pre className={styles.plain}>{markdown}</pre>;
  }
  if (!doc) return <EditorLoading />;
  return (
    <div data-testid="spec-note" className={styles.note}>
      <LitDocTitle doc={doc} />
      <LitDocEditor key={doc.id} doc={doc} specs={editorSpecs} />
      {portals.map(({ id, portal }) => (
        <Fragment key={id}>{portal}</Fragment>
      ))}
    </div>
  );
};
