import {
  BLOCK_ID_ATTR,
  WidgetComponent,
  WidgetViewExtension,
} from '@blocksuite/notesgraph/std';
import type { ExtensionType } from '@blocksuite/notesgraph/store';
import type { FrameworkProvider } from '@notesgraph/infra';
import { css, html, nothing, svg } from 'lit';
import { state } from 'lit/decorators.js';
import { literal, unsafeStatic } from 'lit/static-html.js';

import {
  type AgentRun,
  AgentRunsStore,
  formatTrendValue,
  type Monitor,
  MonitorsService,
  planProgress,
  type PlanRun,
  planRunActive,
  planRunsOnBlock,
  PlansService,
  runsForModel,
  sparklinePath,
  type Trend,
} from '../../../modules/agents';
import { WorkspaceDialogService } from '../../../modules/dialogs';
import { FeatureFlagService } from '../../../modules/feature-flag';
import { WorkbenchService } from '../../../modules/workbench';
import { AgentsFrameworkIdentifier } from './framework';
import { lineTextRects } from './line-text-rects';

const WIDGET_TAG = 'notesgraph-block-agent-runs-widget';

/** Gap kept between the end of the line's text and the chips. */
const GAP_PX = 8;

/** Size of the readings sparkline on a monitor's chip. */
const TREND_WIDTH = 36;
const TREND_HEIGHT = 12;

/**
 * A small chip at the end of a block an agent was put on — run on it directly,
 * or claimed by one working down the list it sits in — that opens the runs
 * that worked on it.
 */
export class BlockAgentRunsWidget extends WidgetComponent {
  static override styles = css`
    /* float at the trailing edge of the block, on the last line of its text;
       _place drops it onto a line of its own when the text runs under it */
    :host {
      position: absolute;
      top: 0;
      right: 0;
      display: flex;
      align-items: center;
      height: 1.6em;
      z-index: 1;
      pointer-events: none;
    }
    .ng-agent-runs-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 0 6px;
      font-size: 12px;
      line-height: 1.6;
      color: var(--notesgraph-text-secondary-color);
      background: var(--notesgraph-hover-color, rgba(0, 0, 0, 0.04));
      border-radius: 4px;
      cursor: pointer;
      user-select: none;
      white-space: nowrap;
      pointer-events: auto;
    }
    .ng-agent-runs-chip[data-single] {
      padding: 0 4px;
      border-radius: 999px;
    }
    .ng-agent-runs-chip:hover {
      color: var(--notesgraph-primary-color);
    }
    .ng-agent-runs-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--notesgraph-primary-color, #1e96eb);
    }
    .ng-agent-runs-chips {
      display: inline-flex;
      gap: 4px;
    }
    .ng-monitor-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--notesgraph-success-color, #10b981);
    }
    .ng-monitor-dot[data-state='error'] {
      background: var(--notesgraph-error-color, #eb4335);
    }
    .ng-monitor-dot[data-state='paused'] {
      background: var(--notesgraph-text-disable-color, #a9a9ad);
    }
    .ng-plan-run-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--notesgraph-primary-color, #1e96eb);
    }
    .ng-plan-run-dot[data-status='waiting'] {
      background: var(--notesgraph-warning-color, #ff8c38);
    }
    .ng-monitor-trend path {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.25;
      stroke-linejoin: round;
      stroke-linecap: round;
    }
    .ng-monitor-trend-value {
      font-variant-numeric: tabular-nums;
    }
  `;

  private _framework: FrameworkProvider | null = null;

  /** Every run on this note; which ones are this block's is worked out in render. */
  @state()
  private accessor docRuns: AgentRun[] = [];

  /** Monitors writing into this block. */
  @state()
  private accessor monitors: Monitor[] = [];

  /** Each monitor's numeric readings over time, once fetched. */
  @state()
  private accessor trends = new Map<string, Trend | null>();

  /** Plan runs started on this block. */
  @state()
  private accessor planRuns: PlanRun[] = [];

  /** Stops the plans' refresh, held while a plan run here is going. */
  private _stopPlansWatch: (() => void) | null = null;

  private _watchPlans(on: boolean, plans: PlansService) {
    if (on && !this._stopPlansWatch) this._stopPlansWatch = plans.watch();
    if (!on && this._stopPlansWatch) {
      this._stopPlansWatch();
      this._stopPlansWatch = null;
    }
  }

  private _followPlans(framework: FrameworkProvider) {
    if (!framework.get(FeatureFlagService).flags.enable_plans.value) return;
    let plans: PlansService;
    try {
      plans = framework.get(PlansService);
    } catch {
      return;
    }
    const docId = this.std.store.id;
    const sub = plans.runs$.subscribe(all => {
      const mine = planRunsOnBlock(all, docId, this.model.id);
      // Most blocks have none: don't re-render them on every refresh.
      if (mine.length || this.planRuns.length) this.planRuns = mine;
      // Poll the server only while a run here can still change.
      this._watchPlans(mine.some(planRunActive), plans);
    });
    this._disposables.add(() => {
      sub.unsubscribe();
      this._watchPlans(false, plans);
    });
    plans.ensureLoaded();
  }

  override firstUpdated() {
    const framework = this.std.getOptional(AgentsFrameworkIdentifier);
    if (!framework) return;
    this._framework = framework;
    let runsStore: AgentRunsStore;
    let monitorsService: MonitorsService;
    try {
      runsStore = framework.get(AgentRunsStore);
      monitorsService = framework.get(MonitorsService);
    } catch {
      // No workspace scope (e.g. a detached editor).
      return;
    }
    const sub = runsStore
      .watchRunsForDoc(this.std.store.id)
      .subscribe(runs => (this.docRuns = runs));
    this._disposables.add(() => sub.unsubscribe());

    const docId = this.std.store.id;
    const monitorsSub = monitorsService.monitors$.subscribe(all => {
      const mine = all.filter(
        m => m.docId === docId && m.blockId === this.model.id
      );
      // Most blocks have none: don't re-render them on every refresh.
      if (mine.length || this.monitors.length) this.monitors = mine;
      for (const monitor of mine) {
        monitorsService
          .trend(monitor)
          .then(trend => {
            if (this.trends.get(monitor.id) === trend) return;
            this.trends = new Map(this.trends).set(monitor.id, trend);
          })
          .catch(() => {});
      }
    });
    this._disposables.add(() => monitorsSub.unsubscribe());
    this._disposables.add(monitorsService.watch());
    this._followPlans(framework);

    // Where the text ends moves with edits and with the editor's width.
    const yText = this.model.text?.yText;
    if (yText) {
      yText.observe(this._schedulePlace);
      this._disposables.add(() => yText.unobserve(this._schedulePlace));
    }
    this._disposables.add(() => {
      this._watchLineWidth(false);
      this._reserveLine(0);
    });
  }

  override updated() {
    this._schedulePlace();
  }

  private _placeFrame = 0;

  /** Whether the last placement moved the chips or reserved room for them. */
  private _placed = false;

  /** Whether the last render drew any chips. */
  private _hasChips = false;

  private _lineResizeObserver: ResizeObserver | null = null;

  /**
   * Follow the line's width only while there are chips on it. The
   * ResizeObserver polyfill re-measures every observed element on each frame
   * after any key press, so one observer per block made typing in a long note
   * lag behind every key.
   */
  private _watchLineWidth(on: boolean) {
    if (!on) {
      this._lineResizeObserver?.disconnect();
      this._lineResizeObserver = null;
      return;
    }
    if (this._lineResizeObserver) return;
    const editor = this._lineEditor();
    if (!editor) return;
    this._lineResizeObserver = new ResizeObserver(this._schedulePlace);
    this._lineResizeObserver.observe(editor);
  }

  private readonly _schedulePlace = () => {
    // Most blocks show no chips: nothing to measure, and nothing to undo
    // unless an earlier placement did something. Checked without touching
    // layout, since this runs inside the edit's own Y.Text observer.
    if (!this._hasChips && !this._placed) return;
    // The line's text re-renders on its own schedule after an edit; measure
    // once it has, not against the text as it was.
    cancelAnimationFrame(this._placeFrame);
    this._placeFrame = requestAnimationFrame(() => this._place());
  };

  /** The inline editor of this block's own line (it comes before its children). */
  private _lineEditor(): HTMLElement | null {
    return (
      this.parentElement
        ?.closest(`[${BLOCK_ID_ATTR}]`)
        ?.querySelector<HTMLElement>('rich-text .inline-editor') ?? null
    );
  }

  /** Room under the line's text for the chips, so they don't sit on the next block. */
  private _reserveLine(height: number) {
    const wrapper = this._lineEditor()?.closest('rich-text')?.parentElement;
    if (wrapper) wrapper.style.paddingBottom = height ? `${height}px` : '';
  }

  /**
   * Sit at the trailing edge of the text's last line when there is room after
   * it; otherwise break onto a line of its own under the text.
   */
  private _place() {
    const parent = this.offsetParent;
    const editor = this._lineEditor();
    const width = this.offsetWidth;
    if (!parent || !editor || !width) {
      this.style.transform = '';
      this._reserveLine(0);
      this._watchLineWidth(false);
      this._placed = false;
      return;
    }
    this._placed = true;
    this._watchLineWidth(true);

    const rects = lineTextRects(editor);
    const end = rects[rects.length - 1];
    const box = parent.getBoundingClientRect();
    const height = this.offsetHeight;
    if (!end || end.right + GAP_PX + width <= box.right) {
      this._reserveLine(0);
      // On a one-line block the first-line placement from the styles is right.
      this.style.transform =
        !end || end.top === rects[0].top
          ? ''
          : `translateY(${end.top - box.top + (end.height - height) / 2}px)`;
      return;
    }
    this._reserveLine(height);
    this.style.transform = `translateY(${end.bottom - box.top}px)`;
  }

  /**
   * Keep a tap on a chip out of the editor: on a phone it would otherwise put
   * the caret in the line and raise the keyboard, and the click is lost.
   */
  private readonly _holdFocus = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly _openMonitor = (e: Event, monitor: Monitor) => {
    e.preventDefault();
    e.stopPropagation();
    const framework = this._framework;
    if (!framework) return;
    if (framework.get(FeatureFlagService).flags.enable_monitor_view.value) {
      framework
        .get(WorkspaceDialogService)
        .open('monitor-view', { monitorId: monitor.id });
      return;
    }
    framework.get(WorkspaceDialogService).open('monitor-editor', {
      docId: monitor.docId,
      blockId: monitor.blockId,
      monitorId: monitor.id,
    });
  };

  private renderMonitor(monitor: Monitor) {
    const state = !monitor.enabled
      ? 'paused'
      : monitor.lastError
        ? 'error'
        : 'ok';
    const title = !monitor.enabled
      ? `${monitor.name}: paused${monitor.lastError ? ` (${monitor.lastError})` : ''}`
      : monitor.lastError
        ? `${monitor.name}: last check failed: ${monitor.lastError}`
        : `${monitor.name}: monitored, next check ${new Date(monitor.nextRunAt * 1000).toLocaleTimeString()}`;
    return html`<span
      class="ng-agent-runs-chip"
      title=${title}
      data-testid="block-monitor"
      @click=${(e: Event) => this._openMonitor(e, monitor)}
      @pointerdown=${this._holdFocus}
      @mousedown=${(e: Event) => e.stopPropagation()}
      ><span class="ng-monitor-dot" data-state=${state}></span
      >📡${this.renderTrend(monitor)}</span
    >`;
  }

  /** A sparkline of its numeric readings and the latest one. */
  private renderTrend(monitor: Monitor) {
    const trend = this.trends.get(monitor.id);
    if (!trend) return nothing;
    return html`<svg
        class="ng-monitor-trend"
        data-testid="block-monitor-trend"
        width=${TREND_WIDTH}
        height=${TREND_HEIGHT}
        viewBox="0 0 ${TREND_WIDTH} ${TREND_HEIGHT}"
        aria-hidden="true"
      >
        ${svg`<path d=${sparklinePath(trend, TREND_WIDTH, TREND_HEIGHT)} />`}
      </svg>
      <span class="ng-monitor-trend-value"
        >${formatTrendValue(trend.latest)}</span
      >`;
  }

  private readonly _openPlans = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    this._framework?.get(WorkbenchService).workbench.open('/agents');
  };

  /** A plan run started here: going or waiting at a gate, and how far along. */
  private renderPlanRun(run: PlanRun) {
    const { done, total, now } = planProgress(run);
    const state =
      run.status === 'waiting'
        ? 'waiting for you at a gate'
        : run.status === 'running'
          ? `running${now ? ` ${now}` : ''}`
          : run.status;
    const title = `${run.name}: ${state}, ${done} of ${total} steps done. Open Agents`;
    return html`<span
      class="ng-agent-runs-chip"
      title=${title}
      aria-label=${title}
      data-testid="block-plan-run"
      data-status=${run.status}
      @click=${this._openPlans}
      @pointerdown=${this._holdFocus}
      @mousedown=${(e: Event) => e.stopPropagation()}
      >${planRunActive(run)
        ? html`<span class="ng-plan-run-dot" data-status=${run.status}></span>`
        : nothing}🏭
      ${done}/${total}</span
    >`;
  }

  private get blockRuns(): AgentRun[] {
    return runsForModel(this.docRuns, this.std.store, this.model);
  }

  private readonly _open = (e: Event, runs: AgentRun[]) => {
    e.preventDefault();
    e.stopPropagation();
    if (!this._framework) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this._framework.get(WorkspaceDialogService).open('agent-block-runs', {
      runIds: runs.map(run => run.id),
      position: [rect.left, rect.top, rect.width, rect.height],
    });
  };

  override render() {
    const runs = this.blockRuns;
    const monitors = this.monitors;
    const planRuns = this.planRuns;
    this._hasChips =
      runs.length > 0 || monitors.length > 0 || planRuns.length > 0;
    if (!this._hasChips) return nothing;
    const running = runs.some(run => run.status === 'running');
    // One run needs no words: the robot in a round bullet, named on hover.
    const single = runs.length === 1;
    const title = single
      ? `Show the run by ${runs[0].agentName} on this block`
      : 'Show the agent runs on this block';
    // One widget for both chips, so they sit side by side at the line's end
    // rather than two floating widgets landing on top of each other.
    return html`<span class="ng-agent-runs-chips"
      >${monitors.map(monitor => this.renderMonitor(monitor))}${planRuns.map(
        run => this.renderPlanRun(run)
      )}${runs.length
        ? html`<span
            class="ng-agent-runs-chip"
            title=${title}
            aria-label=${title}
            data-testid="block-agent-runs"
            ?data-single=${single}
            @click=${(e: Event) => this._open(e, runs)}
            @pointerdown=${this._holdFocus}
            @mousedown=${(e: Event) => e.stopPropagation()}
            >${running
              ? html`<span class="ng-agent-runs-dot"></span>`
              : nothing}🤖${single
              ? nothing
              : ` ${runs.length} agent runs`}</span
          >`
        : nothing}</span
    >`;
  }
}

if (!customElements.get(WIDGET_TAG)) {
  customElements.define(WIDGET_TAG, BlockAgentRunsWidget);
}

/**
 * Editor extensions for the runs chip: the widget on paragraph and list
 * blocks. It reaches the framework through AgentsFrameworkIdentifier, which
 * AgentsViewExtension binds.
 */
export function agentRunsWidgetExtensions(): ExtensionType[] {
  return [
    WidgetViewExtension(
      'notesgraph:paragraph',
      WIDGET_TAG,
      literal`${unsafeStatic(WIDGET_TAG)}`
    ),
    WidgetViewExtension(
      'notesgraph:list',
      WIDGET_TAG,
      literal`${unsafeStatic(WIDGET_TAG)}`
    ),
  ];
}
