# discover-feed: sources

## Code

- `packages/frontend/core/src/desktop/pages/workspace/discover/index.tsx`: the page: `DiscoverPage`, `FeedCard`, `InterestsRow`, `timeAgo`, the 700 ms save, loading, "Load more", "Save as note", the status texts.
- `packages/frontend/core/src/desktop/pages/workspace/discover/feed.ts`: `DEFAULT_TOPICS`, `uniqueTopics`, `fetchServerTopics`, `saveServerTopics`, `topicOptions`, `fetchDiscoverFeed`, `mergeNews`, `isFeedStale`, the feed and picture caches.
- `packages/frontend/core/src/desktop/pages/workspace/discover/interests.ts`: `deriveInterests`, the built-in areas, `interestSearchTopics`, `addInterest`, `removeInterest`, the interest caches and the switch.
- `packages/frontend/core/src/desktop/pages/workspace/discover/records.ts`: `virtualItemsToFeed`, `webSearchNews`, `coveredTopics`, `interleaveFeed`, `appendNewToFeed`, `nextShownFeed`.
- `packages/frontend/core/src/desktop/pages/workspace/discover/relevance.ts`: `rankFeed`, `titleSimilarity`, `interestsToDrop`, `whyShown`, `mergeDismissals`, the marks in the browser and on the server.
- `packages/frontend/core/src/desktop/pages/workspace/discover/article.ts`: `fetchArticle`, the article text for "Save as note".
- `packages/frontend/core/src/desktop/pages/workspace/discover/append-markdown.ts`: adds the article's markdown to the new note.
- `packages/frontend/core/src/desktop/pages/workspace/discover/topics-picker.tsx`: `TopicsPicker`, making, renaming, colouring and deleting a topic.
- `packages/frontend/core/src/desktop/pages/workspace/discover/web-search-row.tsx`: `WebSearchRow`, the row of web search switches.
- `packages/frontend/core/src/desktop/pages/workspace/discover/discover.css.ts`: the page's styles.
- `packages/frontend/core/src/desktop/workbench-router.ts`: the route `/discover`.
- `packages/frontend/core/src/components/root-app-sidebar/index.tsx`: `DiscoverButton`, the "Discover" button of the sidebar.
- `packages/frontend/core/src/modules/link-card/utils.ts`: the sidecar addresses Discover calls (`/clip/news-feed`, `/clip/news-image`, `/clip/read`, `/clip/fetch`).
- `packages/frontend/core/src/modules/virtual-views/crawlers/xml.ts`: `proxyFetchText` and `tagText`, used for the Google News fallback.
- `packages/frontend/core/src/modules/virtual-views/crawlers/web-search.ts`: `WEB_SEARCH_VIEW_TYPE` and `webSearchQuery`, the type and the topic of a web search view.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_discover_relevance`, `enable_discover_save_article` and `enable_web_search_view`.
- `packages/frontend/i18n/src/resources/en.json`: the page's texts, under `com.notesgraph.discover.*`.
- `packages/backend/server/src/plugins/automations/discover-template.ts`: `DISCOVER_TEMPLATES` and the code of `preseed-discover`.
- `packages/backend/server/src/plugins/automations/hooks.ts`: puts the template in the list the server offers.

## Tests

- `packages/frontend/core/src/desktop/pages/workspace/discover/feed.spec.ts`: server topics, items from the sidecar, staleness, topic lists, picker options.
- `packages/frontend/core/src/desktop/pages/workspace/discover/interests.spec.ts`: interests from notes, interest topics, adding and removing.
- `packages/frontend/core/src/desktop/pages/workspace/discover/records.spec.ts`: view cards, web searches, the order of the feed, cards that keep their place.
- `packages/frontend/core/src/desktop/pages/workspace/discover/relevance.spec.ts`: hidden and lowered stories, merged marks, the reasons of "Why this?".
- `packages/frontend/core/src/desktop/pages/workspace/discover/article.spec.ts`: the article text, and when there is none.
- `packages/backend/server/src/plugins/automations/__tests__/discover-template.spec.ts`: the preseed template.

## Related specs

- `capture/link-cards`: the sidecar routes `/clip/news-feed`, `/clip/news-image`, `/clip/read` and `/clip/fetch`.
- `capture/virtual-views`: virtual views and their items, the web search view that the web search row adds and deletes, its runs, and the `webTopics` it saves for the preseed.
- `platform/notes-api`: `/api/notes/discover/topics` and `/api/notes/discover/dismissed`, their limits and who may call them.
- `automations/automations`: how a template is offered, saved and run.
- `platform/feature-flags`: how a flag is turned on and off.
- `notes/sidebar-layout`: hiding the Discover button of the sidebar.
- `notes/journal`: the journal a saved story is added to.

## Requirements with no test

- Discover opens from the sidebar at /discover.
- The feed starts from three topics until the user saves a selection: the page's use of the default; reading the saved list is tested.
- A change of topics is saved after 700 ms, in the browser and on the server: the delay.
- The server's selection wins when Discover opens: the page's handling (the picker changed first, the upload of a local selection, a failed read). Reading the answer is tested.
- The picker offers the selection, the user's own topics and suggestions: making and deleting a topic in the picker.
- A topic can be renamed and recoloured in the picker.
- News for a topic comes from the sidecar, with Google News as the fallback: the fallback and the skipped topic.
- The news of all topics is merged, newest first, at most 80 stories.
- A pulled feed is reused until the next day: the cache and the pull without the loading text. The staleness rule is tested.
- The interests row groups the topics by where they came from.
- Interests are read again after 24 hours or on request.
- The user can add and remove interests: "Undo my changes" and where the lists are kept.
- A saved web search gives the news for its topic: the flag, and the web search's story kept over the same headline.
- A topic is switched to a web search from the page.
- Cards on screen keep their place: what counts as a new selection in the page, and "Load more".
- A card opens the story and shows its picture.
- "Not interesting" hides a story and stories like it: the flag, the toast and "Undo".
- A topic marked three times sinks and is offered for removal: the text and the button on the page.
- Marks are shared between devices: the reads and writes of the page. The merge is tested.
- "Why this?" says where a story came from: the flag and the button.
- "Save as note" makes a note from the story: the note, the journal and the toasts. Reading the article is tested.
- The page says why the feed is empty.

## Open questions

- The news of one topic set is cached under the topics joined by "|", and the list is split on "|" again, so a topic that holds "|" is read as two. Whether a topic may hold "|" is not decided.
- An undone mark is removed from this browser and from the server, but another browser that still holds it adds it back on its next visit, because the merge only adds. Whether an undo was meant to hold across devices is not stated.
- The merged marks are sent to the server only when their number differs from the server's, so a mark that this browser holds with a later time than the server's is not sent.
- The preseed template's code holds a fixed address for the sidecar in a constant (`CLIP_URL`); a server on another address has to edit the saved automation. Whether the address should come from the server's settings is not decided.
- The preseed template adds topics from a note titled "Discover topics", but the Discover page does not read that note, so those topics are pulled ahead and never shown unless they are also picked or are interests.
- The preseed template leaves out interest topics: interests are worked out in the browser and are not stored on the server. Whether their news should be pulled ahead too is not decided.
- Discover asks Google News in US English only (`hl=en-US&gl=US&ceid=US:en`), whatever the app's language. Whether it should follow the app's language is not decided.
