/**
 * What each MCP tool does to the workspace: only reads it, or writes to it,
 * and how. The one list behind the annotations in `tools/list`, the
 * read-only tool set, and the tools an agent at `read` access may call
 * (registry/agent-profiles.ts). Imports nothing, so both sides can use it.
 *
 * A tool's name must be in this list for `defineTool` to accept it, so a new
 * tool can't be added without saying which it is.
 */

interface ReadTool {
  tier: 'read';
  /** Reaches past the workspace, to the web or another service. */
  openWorld?: true;
}

interface WriteTool {
  tier: 'write';
  /** Can overwrite or remove something that is there, not only add to it. */
  destructive: boolean;
  /** The same call sent again changes nothing more. */
  idempotent: boolean;
  openWorld?: true;
}

export type ToolTier = ReadTool | WriteTool;

const read: ReadTool = { tier: 'read' };
const readOutside: ReadTool = { tier: 'read', openWorld: true };
/** Adds something new on every call. */
const adds: WriteTool = {
  tier: 'write',
  destructive: false,
  idempotent: false,
};
/** Sets something to what the call says, over what was there. */
const sets: WriteTool = { tier: 'write', destructive: true, idempotent: true };
/** Changes what is there, and changes it again when sent again. */
const alters: WriteTool = {
  tier: 'write',
  destructive: true,
  idempotent: false,
};

const TOOL_TIERS = {
  read_document: read,
  read_section: read,
  read_comments: read,
  read_canvas: read,
  capture_canvas: read,
  doc_outline: read,
  search: read,
  semantic_search: read,
  keyword_search: read,
  search_blocks: read,
  list_documents: read,
  list_blocks: read,
  get_board: read,
  get_backlinks: read,
  get_links: read,
  get_neighbors: read,
  shortest_path: read,
  query_graph: read,
  notes_health: read,
  deploy_info: read,
  list_agent_runs: read,
  agent_run_status: read,
  automation_run_status: read,
  catch_up: read,
  note_edit_status: read,
  list_plugins: read,
  read_url: readOutside,
  slack_search: readOutside,

  create_document: adds,
  file_task: adds,
  append_to_section: adds,
  link_document: adds,
  create_diagram: adds,
  create_widget: adds,
  create_flashcards: adds,
  attach_file: adds,
  draw_on_canvas: adds,
  comment_on_text: adds,
  reply_to_comment: adds,
  start_agent_run: { ...adds, openWorld: true },
  // Makes the day's page when there is none, else answers the one there is.
  ensure_journal: { tier: 'write', destructive: false, idempotent: true },
  // Code that is a link already keeps the link it has.
  link_code_mentions: { tier: 'write', destructive: false, idempotent: true },

  update_document: sets,
  update_document_meta: sets,
  update_block: sets,
  delete_document: sets,
  delete_blocks: sets,
  withdraw_comment: sets,
  report_monitor_value: sets,
  save_library_analysis: sets,
  set_automation_description: sets,

  // Its note is added again on every call.
  update_task: alters,
  replace_text: alters,
  // The same key replaces the proposal that is waiting.
  propose_note_edits: alters,
  // Each save of the same id is a new version.
  create_plugin: alters,
  // Reads the link again, which may hold newer files than last time.
  import_skills: { ...alters, openWorld: true },
} satisfies Record<string, ToolTier>;

export type McpToolName = keyof typeof TOOL_TIERS;

/** An automation runs code this server knows nothing about: assume the most. */
export const AUTOMATION_TIER: ToolTier = { ...alters, openWorld: true };

export const toolTier = (name: McpToolName): ToolTier => TOOL_TIERS[name];

/** The names of the tools that only read. */
export const READ_TOOL_NAMES: readonly string[] = Object.entries(TOOL_TIERS)
  .filter(([, tool]) => tool.tier === 'read')
  .map(([name]) => name);

/** MCP's hints to a client about a tool, as `tools/list` sends them. */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** All four are always said: MCP takes a missing one as the riskier answer. */
export function toolAnnotations(tool: ToolTier): ToolAnnotations {
  const writes = tool.tier === 'write';
  return {
    readOnlyHint: !writes,
    destructiveHint: writes && tool.destructive,
    idempotentHint: !writes || tool.idempotent,
    openWorldHint: tool.openWorld ?? false,
  };
}
