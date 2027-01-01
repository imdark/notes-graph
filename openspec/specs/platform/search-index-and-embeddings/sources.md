# search-index-and-embeddings: sources

## Code

- `packages/backend/server/src/plugins/indexer/config.ts`: the `indexer.*` config keys and their environment variables.
- `packages/backend/server/src/plugins/indexer/factory.ts`: `SearchProviderFactory`: the registered engine, the `indexer` server feature, `SearchProviderNotFound`.
- `packages/backend/server/src/plugins/indexer/providers/def.ts`: `SearchProvider`, which registers when the config names it.
- `packages/backend/server/src/plugins/indexer/providers/elasticsearch.ts`: `ElasticsearchProvider`: requests, auth header, limits, error mapping, cursors.
- `packages/backend/server/src/plugins/indexer/providers/manticoresearch.ts`: `ManticoresearchProvider`: SQL over `/cli`, scroll cursors, table re-creation.
- `packages/backend/server/src/plugins/indexer/tables/block.ts`: the `block` table's schema and mappings for both engines.
- `packages/backend/server/src/plugins/indexer/tables/doc.ts`: the `doc` table's schema and mappings.
- `packages/backend/server/src/plugins/indexer/event.ts`: `IndexerEvent`: what queues the index jobs, and the 30 second cron.
- `packages/backend/server/src/plugins/indexer/job.ts`: `IndexerJob`: `indexDoc`, `deleteDoc`, `indexWorkspace`, `deleteWorkspace`, `autoIndexWorkspaces`.
- `packages/backend/server/src/plugins/indexer/service.ts`: `IndexerService`: `indexDoc`, `deleteDoc`, `search`, `aggregate`, `searchDocsByKeyword`, `parseInput` (the query language and its refusals), `createTables`, `rebuildManticoreIndexes`, `reindexAllWorkspaces`.
- `packages/backend/server/src/plugins/indexer/resolver.ts`: the GraphQL fields `search`, `aggregate` and `searchDocs`, and the readable-notes filter on team plans.
- `packages/backend/server/src/plugins/indexer/types.ts`: the GraphQL input and result types.
- `packages/backend/server/src/core/utils/blocksuite.ts`: `readAllBlocksFromDocSnapshot`, which turns a note into the rows indexed.
- `packages/common/native/src/doc_parser/read/mod.rs`: `parse_doc_from_binary`, the reader behind it, and `add_link_context`, which adds the headings and types of links.
- `packages/common/native/src/doc_parser/read/sections.rs`: which headings a block is under.
- `packages/common/native/src/doc_parser/markdown/link_type.rs`: reads the `key::` before a link.
- `packages/backend/server/src/data/migrations/1745211351719-create-indexer-tables.ts`: creates the tables.
- `packages/backend/server/src/data/migrations/1763800000000-rebuild-manticore-mixed-script-indexes.ts`: a rebuild of the Manticore tables.
- `packages/backend/server/src/data/migrations/1784500000000-rebuild-block-task-entity-index.ts`: another rebuild.
- `packages/backend/server/src/data/migrations/1798800000000-reindex-link-context.ts`: indexes every note again for the headings and types of links.
- `packages/common/graphql/src/graphql/indexer-search-docs.gql`: the client's `searchDocs` query.
- `packages/backend/server/src/plugins/copilot/config.ts`: `copilot.embedding.url` and `copilot.embedding.model`.
- `packages/backend/server/src/plugins/copilot/embedding/client.ts`: `OpenAICompatibleEmbeddingClient` (batches of 4, one in flight, 5 minute timeout, query prefix, relevance cutoff), `ProductionEmbeddingClient` (the hosted model and rerank), `CopilotEmbeddingClientService` (which one is used).
- `packages/backend/server/src/plugins/copilot/embedding/types.ts`: `splitChunkText`, `MAX_CHUNK_CHARS`, `applyRelevanceCutoff`, `dedupeChunks`, `wrongDimensions`, `EMBEDDING_PAUSE_KEY`, the three tries in `generateEmbeddings`, the events and job names.
- `packages/backend/server/src/plugins/copilot/embedding/job.ts`: `CopilotEmbeddingJob`: the probe and pause, queueing, `embedPendingDocs`, `embedDocChunks`, the file and blob jobs, `cleanupTrashedDocEmbeddings`.
- `packages/backend/server/src/plugins/copilot/runtime/task-policy.ts`: `DEFAULT_EMBEDDING_MODEL` and `DEFAULT_RERANK_MODEL`, the hosted models' names.
- `packages/backend/server/src/base/error/def.ts`: the statuses and messages of `search_provider_not_found`, `invalid_search_provider_request`, `invalid_indexer_input` and `no_copilot_provider_available`.
- `packages/backend/server/src/app.module.ts`: loads the indexer on servers of the `graphql`, `doc` or `front` flavor.
- `packages/backend/server/src/plugins/copilot/cron.ts`: the daily job that queues the cleanup per workspace.
- `packages/backend/server/src/plugins/copilot/context/realtime.ts`: the `workspace.embedding.progress.get` live query and its topic.
- `packages/backend/server/src/models/copilot-workspace.ts`: `findDocsToEmbed`, `checkDocNeedEmbedded`, `getEmbeddingStatus`.
- `packages/backend/server/src/models/copilot-context.ts`: `checkEmbeddingAvailable`, `insertWorkspaceEmbedding`, `finishWorkspaceEmbedding`, `fulfillEmptyEmbedding`, `deleteWorkspaceEmbedding`.
- `packages/backend/server/src/models/common/copilot.ts`: `EMBEDDING_DIMENSIONS`.
- `packages/backend/server/src/core/sync/gateway.ts`: emits `workspace.embedding` when a client joins a workspace.
- `packages/frontend/core/src/modules/workspace-indexer-embedding/view/embedding-progress.tsx`: the progress and pause shown in the workspace settings.
- `scripts/prod/embedding-sidecar.md`: how the sidecar is run in production, and what changing the model does.

## Tests

- `packages/backend/server/src/plugins/indexer/__tests__/event.spec.ts`: which events queue which jobs, and nothing when off.
- `packages/backend/server/src/plugins/indexer/__tests__/job.spec.ts`: the index jobs, the 180 day rule.
- `packages/backend/server/src/plugins/indexer/__tests__/service.spec.ts`: writes, the query language, search, aggregation, deletes, keyword search, the Manticore rebuild.
- `packages/backend/server/src/plugins/indexer/__tests__/reindex.spec.ts`: the migration that indexes every note again.
- `packages/common/native/src/doc_parser/read/mod.rs`, `packages/common/native/src/doc_parser/markdown/link_type.rs`: their own tests cover the headings and types of links.
- `packages/backend/server/src/plugins/indexer/__tests__/providers/elasticsearch.spec.ts`: Elasticsearch requests and results.
- `packages/backend/server/src/plugins/indexer/__tests__/providers/manticoresearch.spec.ts`: Manticore requests and results, Chinese, Korean and Japanese matching.
- `packages/backend/server/src/plugins/copilot/embedding/__tests__/openai-compatible.spec.ts`: batches, order, errors, one request at a time, the query prefix, the relevance cutoff, the retry.
- `packages/backend/server/src/plugins/copilot/embedding/__tests__/probe.spec.ts`: the probe, the pause and its reason, the retry after 60 seconds.
- `packages/backend/server/src/plugins/copilot/embedding/__tests__/no-provider.spec.ts`: the pause when a provider goes missing.
- `packages/backend/server/src/plugins/copilot/embedding/__tests__/model-change.spec.ts`: re-embedding after a model change, resuming, the placeholder's model.
- `packages/backend/server/src/plugins/copilot/embedding/__tests__/split-chunk.spec.ts`: how text is split into chunks.
- `packages/frontend/core/src/modules/workspace-indexer-embedding/view/embedding-progress.spec.tsx`: the paused and running states in the settings.

## Related specs

- `inherited/quick-search`: the app's search, the main reader of `searchDocs` and of the app's own local index.
- `mcp/mcp-read-and-search`: the agent tools that search by keyword and by meaning.
- `agents/ai-chat`: chat contexts, whose files and notes are embedded by the jobs here, and the semantic matching it asks for.
- `notes/living-answers`: reads the `tags` field of the block index and both kinds of search.
- `notes/task-lines`: the to-do and status fields kept on block rows.
- `inherited/local-first-sync`: the sync gateway whose join starts a workspace's embedding, and the document events that start indexing.
- `inherited/accounts-workspaces-sharing`: `Workspace.Read`, `Workspace.Copilot`, `Doc.Read` and team plans.
- `inherited/admin-and-billing`: the plans that decide whether search is limited to readable notes.
- `platform/production-operations`: running the search engine and the embedding sidecar in production.

## Requirements with no test

- The keyword index is turned on and pointed at a search engine by config: the server feature and the "Search provider not found." failure. The off switch is tested.
- The search engine's settings can come from the environment: all of it.
- Requests to the search engine are authenticated and bounded: all of it. The provider tests talk to a real engine without auth and do not cover the limits.
- An error answer from the search engine fails the request: all of it.
- A linking block's row names the headings it is under: a section that runs across note blocks, and a link outside every note block, are not tested.
- Chinese, Japanese and Korean text can be searched: Korean and Japanese on Elasticsearch. Chinese is tested on both engines.
- Indexing a note replaces its rows: the skip of an empty note and the failure that is logged and not tried again. The rows and the queued embedding update are tested.
- Results can be grouped by note or by flavour: what `limit` bounds and what a count holds on each engine.
- A keyword search result names the note and shows the match: the authors' profiles.
- The pause reason names the model and not the endpoint: a reason from an HTTP status or a count of vectors.
- A note embedded for a chat context reports its outcome: all of it.
- A note that was deleted or trashed is removed from the index: the two queued jobs and the dropping of a waiting job.
- Indexing a workspace brings the index in line with its note list: a note in the trash (the tests use ids that are missing altogether).
- Workspaces not yet indexed are picked up in the background: the batch size.
- A deleted user's workspaces leave the index: dropping a waiting `indexer.indexWorkspace` job.
- A search is a small query language over one table: the refusals for missing parts.
- The workspace GraphQL type offers search and aggregate: all of it. No test calls the resolver.
- Notes can be searched by keyword: the boost of the title block and the default of 20; the resolver field itself and its limit to readable notes on a team plan.
- The index tables are created and rebuilt by data migrations: creating the tables, and a rebuild on Elasticsearch.
- Embeddings need a vector-capable database: all of it.
- An OpenAI-compatible endpoint can serve the embeddings: that a set URL replaces the hosted model.
- One request at a time goes to the endpoint: the 5 minute limit.
- A changed note is queued for embedding: all of it.
- Opening a workspace queues its notes that need embedding: all of it; the query that picks the notes is not run in a test.
- A note is embedded again only when it has to be: the 10 minute rule, the whitespace comparison and the skipped ids.
- A note is embedded chunk by chunk, each saved as it is done: the header, and removing chunks the note no longer has.
- Embeddings of notes that are gone are removed: all of it.
- Embeddings of deleted and trashed notes are cleaned up daily: all of it.
- Files and blobs are embedded by their own jobs: all of it.
- With the hosted model, matches are reranked by a model: all of it.
- Embedding progress and the pause reason can be watched: all of it on the server. The app's view of it is tested.

## Open questions

- `scripts/prod/embedding-sidecar.md` describes a Text Embeddings Inference container serving `mixedbread-ai/mxbai-embed-large-v1` with no published port and a memory limit. Its compose file is kept only on the production host, so none of that is checked by the code or written as a requirement.
- The default of `copilot.embedding.model` is `qwen3-embedding:0.6b`, a model the doc says was dropped in production for being too slow; the config comments still give Ollama as the example. Production sets the model by environment variable.
- `searchDocs` does not check `Workspace.Read` itself as `search` and `aggregate` do. It relies on how the workspace field it hangs from was resolved.
- Any failure while a note is indexed, a refused write to the search engine included, is logged as "failed to parse" and the job succeeds. The note is not retried, can be left with its `doc` row and no `block` rows, and gets no embedding update. Whether an engine failure should fail the job is undecided.
- On Manticore Search an aggregation groups one page of matching rows, so `searchDocs` with a limit of 20 reads 20 rows and can answer fewer than 20 notes while more notes match, and a group's count is not its total. On Elasticsearch the limit bounds the groups.
- `hasMore` in the `search` and `aggregate` answers is true whenever the page holds a row, also on the last page.
- The progress total counts every stored note that is not ignored, notes in the trash included; those hold a placeholder and so count as embedded.
- The daily cleanup job is queued for every workspace even when the database has no vector tables; the per-workspace job then does nothing.
- The probe is one try, while embedding a chunk gets 3 tries, so one slow answer at start pauses embedding for 60 seconds.
- `indexer.indexWorkspace` tries to drop a waiting delete job by the bare workspace id, while those jobs are queued as `deleteWorkspace/<workspace>`. The removal can never match.
- `indexer.deleteWorkspace` is queued only when a user is deleted. Nothing queues it when a workspace itself is deleted.
- `indexer.indexDoc` does not look at the trash. A note that changes while in the trash is indexed again, and stays findable until the next `indexer.indexWorkspace` pass removes it.
- A note's rows are deleted and written in separate requests, so a search between them can miss the note's blocks.
- The 5 minute replacement of a waiting `copilot.embedding.docs` job happens only for the `workspace.doc.embedding` event, not for the two other ways a note is queued.
- `indexer.provider.endpoint` defaults to a local address even when the index is on, so a deployment that turns it on without setting the endpoint fails at the first request, not at start.
- Semantic matching itself (the default of 5 results, the 0.5 distance threshold, fetching twice the number asked before ranking) lives in `plugins/copilot/context/service.ts` and is left to the capabilities that call it.
