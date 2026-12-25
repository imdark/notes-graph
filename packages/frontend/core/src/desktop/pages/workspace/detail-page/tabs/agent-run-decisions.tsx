import type { RemoteDecision } from '@notesgraph/core/modules/agents';
import { Fragment, type Ref } from 'react';

import * as styles from './agents.css';

export type TextPart = { text: string } | { url: string; label: string };

/** A Markdown link, or a bare http(s) URL up to whitespace or a quote. */
const LINK_RE =
  /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"'`]+/g;

const count = (text: string, ch: string) => text.split(ch).length - 1;

/**
 * A bare URL without the punctuation of the sentence it ends: a full stop,
 * or a closing bracket it has no opening one for ("(see https://x.y/z)").
 */
const trimUrl = (url: string) => {
  let end = url.length;
  while (end > 0) {
    const head = url.slice(0, end);
    const last = head[end - 1];
    if (
      '.,;:!?'.includes(last) ||
      (last === ')' && count(head, ')') > count(head, '(')) ||
      (last === ']' && count(head, ']') > count(head, '['))
    ) {
      end -= 1;
    } else break;
  }
  return url.slice(0, end);
};

/**
 * Splits a decision's text into plain runs and the links in it, in order,
 * so evidence like "PR https://github.com/o/r/pull/9." opens the PR.
 */
export const linkParts = (text: string): TextPart[] => {
  const parts: TextPart[] = [];
  let at = 0;
  const push = (plain: string) => {
    if (!plain) return;
    const prev = parts[parts.length - 1];
    if (prev && 'text' in prev) prev.text += plain;
    else parts.push({ text: plain });
  };
  for (const match of text.matchAll(LINK_RE)) {
    const start = match.index;
    const [whole, label, href] = match;
    const url = href ?? trimUrl(whole);
    push(text.slice(at, start));
    parts.push({ url, label: label ?? url });
    at = start + (href ? whole.length : url.length);
  }
  push(text.slice(at));
  return parts;
};

const LinkedText = ({ text }: { text: string }) => (
  <>
    {linkParts(text).map((part, i) =>
      'url' in part ? (
        <a key={i} href={part.url} target="_blank" rel="noreferrer">
          {part.label}
        </a>
      ) : (
        <Fragment key={i}>{part.text}</Fragment>
      )
    )}
  </>
);

export const decisionCount = (n: number) =>
  `${n} decision${n === 1 ? '' : 's'}`;

/**
 * A run's decision log (mcp__run__log_decision): each choice it made, why,
 * what it rests on and what came of it, in the order it logged them.
 */
export const AgentRunDecisions = ({
  decisions,
  ref,
}: {
  decisions: RemoteDecision[];
  ref?: Ref<HTMLDivElement>;
}) => {
  if (decisions.length === 0) return null;
  return (
    <div
      ref={ref}
      className={styles.section}
      style={{ alignItems: 'stretch' }}
      data-testid="agent-run-decisions"
    >
      <span className={styles.sectionLabel}>
        Decisions ({decisions.length})
      </span>
      <ol className={styles.decisionList}>
        {decisions.map((decision, i) => {
          const fields = (
            [
              ['Why', decision.why],
              ['Evidence', decision.evidence],
              ['Result', decision.result],
            ] satisfies [string, string | null][]
          ).flatMap(([label, value]) =>
            value ? [[label, value] as const] : []
          );
          return (
            <li
              key={decision.id}
              className={styles.decisionItem}
              data-testid="agent-run-decision"
            >
              <span className={styles.decisionNumber}>{i + 1}.</span>
              <p className={styles.decisionText}>
                <LinkedText text={decision.decision} />
              </p>
              {fields.length > 0 ? (
                <dl className={styles.decisionFields}>
                  {fields.map(([label, value]) => (
                    <Fragment key={label}>
                      <dt className={styles.decisionLabel}>{label}</dt>
                      <dd
                        className={styles.decisionValue}
                        data-testid={`agent-run-decision-${label.toLowerCase()}`}
                      >
                        <LinkedText text={value} />
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
};
