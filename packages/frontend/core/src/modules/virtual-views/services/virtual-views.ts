import { notify } from '@notesgraph/component';
import { LiveData, Service } from '@notesgraph/infra';
import type { Observable } from 'rxjs';

import type { AutomationsService } from '../../agents/services/automations';
import { FetchService, type WorkspaceServerService } from '../../cloud';
import type { DocsService } from '../../doc';
import type { FeatureFlagService } from '../../feature-flag';
import type { WorkspaceService } from '../../workspace';
import { type CrawledItem, getCrawler } from '../crawlers';
import { encryptSecret } from '../crawlers/crypto';
import {
  WEB_SEARCH_REFRESH_MS,
  WEB_SEARCH_VIEW_TYPE,
  webSearchQuery,
} from '../crawlers/web-search';
import { VirtualViews } from '../entities/virtual-views';
import type {
  VirtualDataPoint,
  VirtualItem,
  VirtualView,
  VirtualViewsStore,
} from '../stores/virtual-views';
import {
  chatToItem,
  readChats,
  readMessages,
  WHATSAPP_REFRESH_MS,
  WHATSAPP_TEMPLATE_ID,
  WHATSAPP_VIEW_TYPE,
  whatsAppConfig,
  type WhatsAppMessages,
} from '../whatsapp';
import { WhatsAppNotes } from './whatsapp-notes';

export interface TrackerInput {
  url: string;
  label?: string;
  pattern?: string;
  unit?: string;
  alertOp?: 'below' | 'above';
  alertValue?: number;
}

export interface ImapInput {
  label?: string;
  host: string;
  port?: number;
  secure?: boolean;
  user: string;
  password: string;
  mailbox?: string;
}

export interface GmailInput {
  label?: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  query?: string;
}

const toCrawledItem = (item: VirtualItem): CrawledItem => ({
  externalId: item.externalId,
  title: item.title,
  url: item.url,
  snippet: item.snippet ?? undefined,
  thumbnail: item.thumbnail ?? undefined,
  publishedAt: item.publishedAt ?? undefined,
});

export class VirtualViewsService extends Service {
  constructor(
    private readonly store: VirtualViewsStore,
    private readonly automations: AutomationsService,
    private readonly workspaceServer: WorkspaceServerService,
    private readonly featureFlags: FeatureFlagService,
    private readonly docs: DocsService,
    private readonly workspace: WorkspaceService
  ) {
    super();
  }

  views = this.framework.createEntity(VirtualViews);

  /** The WhatsApp chats that sync to notes. */
  readonly whatsAppNotes = new WhatsAppNotes(
    this.store,
    this.automations,
    this.docs,
    (docId, signal) =>
      this.workspace.workspace.engine.doc.waitForSynced(docId, signal)
  );

  /** The WhatsApp chat open on screen (from the sidebar or Ctrl+K), if any. */
  openChat$ = new LiveData<{
    viewId: string;
    jid: string;
    name: string;
  } | null>(null);

  /**
   * Open an item inside the app when its view reads it there (a WhatsApp
   * chat); returns false for an item that is a link to open instead.
   */
  openItem(item: Pick<VirtualItem, 'viewId' | 'externalId' | 'title'>) {
    if (this.store.getView(item.viewId)?.type !== WHATSAPP_VIEW_TYPE) {
      return false;
    }
    this.openChat$.setValue({
      viewId: item.viewId,
      jid: item.externalId,
      name: item.title,
    });
    return true;
  }

  /** Views currently being (re)crawled, by id. */
  crawling$ = new LiveData<ReadonlySet<string>>(new Set());

  watchItems(viewId: string): Observable<VirtualItem[]> {
    return this.store.watchItems(viewId);
  }

  watchAllItems(): Observable<VirtualItem[]> {
    return this.store.watchAllItems();
  }

  watchDataPoints(viewId: string): Observable<VirtualDataPoint[]> {
    return this.store.watchDataPoints(viewId);
  }

  /** Create a price/value tracker and take the first reading. */
  async addTracker(input: TrackerInput): Promise<string> {
    if (!/^https?:\/\//.test(input.url.trim())) {
      throw new Error('Enter a full page URL (https://…)');
    }
    let name = input.label?.trim();
    if (!name) {
      try {
        name = new URL(input.url).hostname.replace(/^www\./, '');
      } catch {
        name = input.url;
      }
    }
    const view = this.store.createView({
      type: 'tracker',
      name,
      config: {
        url: input.url.trim(),
        pattern: input.pattern?.trim() || undefined,
        unit: input.unit?.trim() || undefined,
        alertOp: input.alertOp,
        alertValue: input.alertValue,
      },
    });
    this.crawl(view.id).catch(console.error);
    return view.id;
  }

  /**
   * Add a virtual view from user input (e.g. a YouTube channel URL/handle/id),
   * then crawl it once. Returns the new view id.
   */
  async addView(type: string, input: string): Promise<string> {
    const crawler = getCrawler(type);
    if (!crawler) {
      throw new Error(`Unknown virtual view type: ${type}`);
    }
    if (!crawler.parse) {
      throw new Error(`${type} views must be added via their own form`);
    }
    const { config, name } = await crawler.parse(input);
    if (type === WEB_SEARCH_VIEW_TYPE) {
      const same = this.webSearchView(webSearchQuery(config));
      if (same) return same.id;
    }
    const view = this.store.createView({
      type,
      name: name ?? input,
      config,
    });
    this.crawl(view.id).catch(console.error);
    if (type === WEB_SEARCH_VIEW_TYPE) this.shareWebTopics();
    return view.id;
  }

  /** The saved web search for `query`, ignoring case, if there is one. */
  webSearchView(query: string): VirtualView | undefined {
    const key = query.trim().toLowerCase();
    return this.webSearchViews().find(
      view => webSearchQuery(view.config).toLowerCase() === key
    );
  }

  private webSearchViews(): VirtualView[] {
    return this.store
      .listViews()
      .filter(view => view.type === WEB_SEARCH_VIEW_TYPE);
  }

  private get serverFetch() {
    return this.workspaceServer.server?.scope.get(FetchService).fetch;
  }

  /**
   * Tell the server which topics web searches cover, so the morning Discover
   * preseed leaves them out. If this fails the preseed only does extra work.
   */
  private shareWebTopics() {
    const webTopics = this.webSearchViews()
      .map(view => webSearchQuery(view.config))
      .filter(Boolean)
      .slice(0, 100);
    this.serverFetch?.('/api/notes/discover/topics', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ webTopics }),
    }).catch(console.error);
  }

  /** Add an IMAP mailbox view (app password; password encrypted at rest). */
  async addEmailImap(input: ImapInput): Promise<string> {
    if (!input.host.trim() || !input.user.trim() || !input.password) {
      throw new Error('Host, user and password are required');
    }
    const view = this.store.createView({
      type: 'imap',
      name: input.label?.trim() || `${input.user} (${input.host})`,
      config: {
        host: input.host.trim(),
        port: input.port,
        secure: input.secure ?? true,
        user: input.user.trim(),
        password: await encryptSecret(input.password),
        mailbox: input.mailbox?.trim() || 'INBOX',
      },
    });
    this.crawl(view.id).catch(console.error);
    return view.id;
  }

  /** Add a Gmail view (OAuth refresh token; secrets encrypted at rest). */
  async addGmail(input: GmailInput): Promise<string> {
    if (
      !input.clientId.trim() ||
      !input.clientSecret.trim() ||
      !input.refreshToken.trim()
    ) {
      throw new Error('Client id, secret and refresh token are required');
    }
    const view = this.store.createView({
      type: 'gmail',
      name: input.label?.trim() || 'Gmail',
      config: {
        clientId: input.clientId.trim(),
        clientSecret: await encryptSecret(input.clientSecret.trim()),
        refreshToken: await encryptSecret(input.refreshToken.trim()),
        query: input.query?.trim() || 'in:inbox',
      },
    });
    this.crawl(view.id).catch(console.error);
    return view.id;
  }

  /** Add a Google Drive view (OAuth refresh token; secrets encrypted). */
  async addGoogleDrive(input: GmailInput): Promise<string> {
    if (
      !input.clientId.trim() ||
      !input.clientSecret.trim() ||
      !input.refreshToken.trim()
    ) {
      throw new Error('Client id, secret and refresh token are required');
    }
    const view = this.store.createView({
      type: 'gdrive',
      name: input.label?.trim() || 'Google Drive',
      config: {
        clientId: input.clientId.trim(),
        clientSecret: await encryptSecret(input.clientSecret.trim()),
        refreshToken: await encryptSecret(input.refreshToken.trim()),
        query: input.query?.trim() || 'trashed = false',
      },
    });
    this.crawl(view.id).catch(console.error);
    return view.id;
  }

  /**
   * Add a WhatsApp view read from WhatsApp for Mac on `target` (a wf
   * device): makes the automation from its template, deploys it there and
   * reads the chats once. See ../whatsapp.ts.
   */
  async addWhatsApp(target: string): Promise<string> {
    const template = (await this.automations.templates()).find(
      t => t.id === WHATSAPP_TEMPLATE_ID
    );
    if (!template) {
      throw new Error('This server has no WhatsApp automation yet.');
    }
    const { automation } = await this.automations.create(
      {
        name: template.name,
        description: template.description,
        runtime: template.runtime,
        requires: template.requires,
        triggers: template.triggers,
        secrets: [],
        timeoutSeconds: template.timeoutSeconds ?? 120,
        maxRetries: 0,
        enabled: true,
      },
      template.code
    );
    await this.automations.deploy(automation.id, target);
    const view = this.store.createView({
      type: WHATSAPP_VIEW_TYPE,
      name: 'WhatsApp',
      config: { automationId: automation.id, target },
    });
    this.crawl(view.id).catch(console.error);
    return view.id;
  }

  /** A WhatsApp chat's recent messages, read now from the Mac, for the screen. */
  async whatsAppMessages(
    viewId: string,
    jid: string,
    options: { limit?: number; signal?: AbortSignal } = {}
  ): Promise<WhatsAppMessages> {
    const config = whatsAppConfig(this.store.getView(viewId)?.config ?? {});
    if (!config) throw new Error('This WhatsApp view has lost its setup.');
    return readMessages(this.automations, config, jid, options);
  }

  async crawl(viewId: string): Promise<void> {
    const view = this.store.getView(viewId);
    if (!view) return;
    if (view.type === WHATSAPP_VIEW_TYPE) {
      return this.crawlWhatsApp(viewId, view.config);
    }
    if (view.type === WEB_SEARCH_VIEW_TYPE) return this.crawlWebSearch(viewId);
    return this.crawlView(view);
  }

  private async crawlView(view: VirtualView): Promise<void> {
    const viewId = view.id;
    const crawler = getCrawler(view.type);
    if (!crawler) return;

    this.setCrawling(viewId, true);
    try {
      if (crawler.kind === 'timeseries' && crawler.sample) {
        const previous = this.store.listDataPoints(viewId).at(-1)?.value;
        const { value } = await crawler.sample(view.config);
        this.store.appendDataPoint(viewId, value, Date.now());
        this.maybeAlert(view.name, view.config, previous, value);
      } else if (crawler.crawl) {
        const result = await crawler.crawl(view.config, {
          serverFetch: this.serverFetch,
          lastCrawledAt: view.lastCrawledAt,
        });
        // Deleted while it was being crawled: storing items would orphan them.
        if (!this.store.getView(viewId)) return;
        this.store.replaceItems(
          viewId,
          crawler.merge
            ? crawler.merge(
                this.store.listItems(viewId).map(toCrawledItem),
                result.items
              )
            : result.items
        );
        if (result.name) {
          this.store.updateView(viewId, { name: result.name });
        }
      }
      this.store.updateView(viewId, {
        lastCrawledAt: Date.now(),
        lastError: null,
      });
    } catch (error) {
      this.store.updateView(viewId, {
        lastError: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      this.setCrawling(viewId, false);
    }
  }

  private readonly inFlight = new Map<string, Promise<void>>();
  /** When each web search was last tried, whether or not it worked. */
  private readonly webSearchTried = new Map<string, number>();

  /** One run at a time per search, since each is paid for. */
  private crawlWebSearch(viewId: string): Promise<void> {
    const running = this.inFlight.get(viewId);
    if (running) return running;
    const view = this.store.getView(viewId);
    if (!view) return Promise.resolve();
    this.webSearchTried.set(viewId, Date.now());
    const run = this.crawlView(view).finally(() =>
      this.inFlight.delete(viewId)
    );
    this.inFlight.set(viewId, run);
    return run;
  }

  /** One read at a time per view: a refresh while one runs joins it. */
  private crawlWhatsApp(
    viewId: string,
    config: Record<string, unknown>
  ): Promise<void> {
    const running = this.inFlight.get(viewId);
    if (running) return running;
    const read = (async () => {
      this.setCrawling(viewId, true);
      try {
        const setup = whatsAppConfig(config);
        if (!setup) throw new Error('This WhatsApp view has lost its setup.');
        const chats = await readChats(this.automations, setup);
        this.store.replaceItems(viewId, chats.map(chatToItem));
        this.store.updateView(viewId, { lastCrawledAt: Date.now() });
        if (this.featureFlags.flags.enable_whatsapp_notes.value) {
          await this.whatsAppNotes.sync(viewId);
        }
        this.store.updateView(viewId, { lastError: null });
      } catch (error) {
        this.store.updateView(viewId, {
          lastError: error instanceof Error ? error.message : String(error),
        });
        throw error;
      } finally {
        this.setCrawling(viewId, false);
        this.inFlight.delete(viewId);
      }
    })();
    this.inFlight.set(viewId, read);
    return read;
  }

  /** Notify when a tracked value newly crosses its threshold. */
  private maybeAlert(
    name: string,
    config: Record<string, unknown>,
    previous: number | undefined,
    value: number
  ) {
    const op = config.alertOp as 'below' | 'above' | undefined;
    const threshold = config.alertValue as number | undefined;
    if (!op || typeof threshold !== 'number') return;

    const meets = (v: number) =>
      op === 'below' ? v < threshold : v > threshold;
    // Only fire on a fresh crossing (not every crawl while still past it).
    if (meets(value) && (previous === undefined || !meets(previous))) {
      const unit = config.unit ? String(config.unit) : '';
      notify.success({
        title: name,
        message: `Now ${unit}${value} (${op} ${unit}${threshold})`,
      });
    }
  }

  async crawlAll(): Promise<void> {
    const views = this.views.views$.value ?? [];
    await Promise.allSettled(views.map(view => this.crawl(view.id)));
  }

  /**
   * Crawl any view that hasn't been synced within `maxAgeMs` (default 30 min) —
   * the "live" part, triggered on app/sidebar load so channels stay fresh
   * without a persistent background timer.
   */
  async refreshStale(maxAgeMs = 30 * 60 * 1000): Promise<void> {
    const now = Date.now();
    const views = this.views.views$.value ?? [];
    const stale = views.filter(view => {
      if (view.type === WEB_SEARCH_VIEW_TYPE) {
        return this.webSearchDue(view, now, maxAgeMs);
      }
      // WhatsApp is read from the Mac, so it is worth reading more often.
      // Half the interval: a read is dated when it ends, a few seconds after
      // the check that began it, so the next check finds it younger than that.
      const age =
        view.type === WHATSAPP_VIEW_TYPE
          ? Math.min(maxAgeMs, WHATSAPP_REFRESH_MS / 2)
          : maxAgeMs;
      return !view.lastCrawledAt || now - view.lastCrawledAt > age;
    });
    await Promise.allSettled(stale.map(view => this.crawl(view.id)));
  }

  /** Run the saved web searches that are due. */
  async refreshWebSearches(): Promise<void> {
    const now = Date.now();
    const due = this.webSearchViews().filter(view =>
      this.webSearchDue(view, now)
    );
    await Promise.allSettled(due.map(view => this.crawl(view.id)));
  }

  /** Due twice a day; one that failed waits `retryMs` before the next try. */
  private webSearchDue(
    view: VirtualView,
    now: number,
    retryMs = 30 * 60 * 1000
  ): boolean {
    if (!this.featureFlags.flags.enable_web_search_view.value) return false;
    return (
      now - (view.lastCrawledAt ?? 0) > WEB_SEARCH_REFRESH_MS &&
      now - (this.webSearchTried.get(view.id) ?? 0) > retryMs
    );
  }

  renameView(viewId: string, name: string) {
    this.store.updateView(viewId, { name });
  }

  deleteView(viewId: string) {
    const type = this.store.getView(viewId)?.type;
    this.store.deleteView(viewId);
    if (type === WEB_SEARCH_VIEW_TYPE) this.shareWebTopics();
  }

  private setCrawling(viewId: string, on: boolean) {
    const next = new Set(this.crawling$.value);
    if (on) {
      next.add(viewId);
    } else {
      next.delete(viewId);
    }
    this.crawling$.setValue(next);
  }
}
