import type { FlagInfo } from './types';

// const isNotStableBuild = BUILD_CONFIG.appBuildType !== 'stable';
const isCanaryBuild = BUILD_CONFIG.appBuildType === 'canary';
const isMobile = BUILD_CONFIG.isMobileEdition;
const isIOS = BUILD_CONFIG.isIOS;
const isAndroid = BUILD_CONFIG.isAndroid;

export const NOTESGRAPH_FLAGS = {
  enable_ai: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai.description',
    hide: true,
    configurable: true,
    defaultState: true,
  },
  enable_ai_network_search: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-network-search.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-network-search.description',
    hide: true,
    configurable: false,
    defaultState: true,
  },
  enable_ai_playground: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-model-switch.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-model-switch.description',
    configurable: isCanaryBuild,
    defaultState: isCanaryBuild,
  },
  enable_edgeless_text: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_edgeless_text',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-edgeless-text.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-edgeless-text.description',
    configurable: false,
    defaultState: true,
  },
  enable_color_picker: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_color_picker',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-color-picker.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-color-picker.description',
    configurable: false,
    defaultState: true,
  },
  enable_ai_chat_block: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_ai_chat_block',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-chat-block.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-chat-block.description',
    configurable: false,
    defaultState: true,
  },
  enable_ai_onboarding: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_ai_onboarding',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-onboarding.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-onboarding.description',
    configurable: false,
    defaultState: true,
  },
  enable_mind_map_import: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_mind_map_import',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-mind-map-import.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-mind-map-import.description',
    configurable: false,
    defaultState: true,
  },
  enable_block_meta: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_block_meta',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-block-meta.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-block-meta.description',
    configurable: isCanaryBuild,
    defaultState: true,
  },

  enable_emoji_folder_icon: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-emoji-folder-icon.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-emoji-folder-icon.description',

    feedbackType: 'discord',
    feedbackLink: 'https://notesgraph.com/redirect/discord',
    configurable: false,
    defaultState: true,
  },
  enable_emoji_doc_icon: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-emoji-doc-icon.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-emoji-doc-icon.description',
    feedbackType: 'discord',
    feedbackLink: 'https://notesgraph.com/redirect/discord',
    configurable: false,
    defaultState: true,
  },
  enable_editor_settings: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-editor-settings.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-editor-settings.description',
    configurable: false,
    defaultState: true,
  },
  enable_theme_editor: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-theme-editor.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-theme-editor.description',
    // Reachable on every desktop build (opt-in via experimental features), so
    // the theme presets gallery + custom theme editor are usable on stable too.
    configurable: !isMobile,
    defaultState: isCanaryBuild,
  },
  enable_advanced_block_visibility: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_advanced_block_visibility',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-advanced-block-visibility.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-advanced-block-visibility.description',
    configurable: true,
    defaultState: false,
  },
  enable_mobile_keyboard_toolbar: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_mobile_keyboard_toolbar',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-mobile-keyboard-toolbar.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-mobile-keyboard-toolbar.description',
    configurable: false,
    defaultState: isMobile,
  },
  enable_mobile_linked_doc_menu: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_mobile_linked_doc_menu',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-mobile-linked-doc-menu.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-mobile-linked-doc-menu.description',
    configurable: false,
    defaultState: isMobile,
  },
  enable_mobile_edgeless_editing: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-mobile-edgeless-editing.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-mobile-edgeless-editing.description',
    configurable: isMobile,
    defaultState: false,
  },
  enable_pdf_embed_preview: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-pdf-embed-preview.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-pdf-embed-preview.description',
    configurable: !isMobile,
    defaultState: true,
  },
  enable_editor_rtl: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-editor-rtl.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-editor-rtl.description',
    configurable: isCanaryBuild,
    defaultState: false,
  },
  enable_mobile_ai_button: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable AI Button',
    description: 'Enable AI Button on mobile',
    configurable: isMobile && isIOS,
    defaultState: isMobile && isIOS,
  },
  enable_mermaid_wasm_native_renderer: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable Native Mermaid Renderer',
    description:
      'Use the new Mermaid renderer backend. Web uses WASM, desktop uses native, and mobile always uses native. The native renderer is more than 10x faster, but its styling/aesthetic quality and the types of graphics it supports are not as good as the JS version.',
    configurable: !isIOS && !isAndroid,
    defaultState: isIOS || isAndroid,
  },
  enable_turbo_renderer: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_turbo_renderer',
    displayName: 'Enable Turbo Renderer',
    description: 'Enable experimental edgeless turbo renderer',
    configurable: isCanaryBuild,
    defaultState: false,
  },
  enable_dom_renderer: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_dom_renderer',
    displayName: 'Enable DOM Renderer',
    description: 'Enable DOM renderer for graphics elements',
    configurable: true,
    defaultState: false,
  },
  enable_edgeless_scribbled_style: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_edgeless_scribbled_style',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-edgeless-scribbled-style.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-edgeless-scribbled-style.description',
    configurable: isCanaryBuild,
    defaultState: false,
  },
  enable_table_virtual_scroll: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_table_virtual_scroll',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-table-virtual-scroll.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-table-virtual-scroll.description',
    configurable: isCanaryBuild,
    defaultState: false,
  },
  enable_setting_subpage_animation: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable Setting Subpage Animation',
    description: 'Apply animation for setting subpage open/close',
    configurable: isCanaryBuild,
    defaultState: false,
  },
  enable_adapter_panel: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-adapter-panel.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-adapter-panel.description',
    configurable: isCanaryBuild,
    defaultState: false,
  },
  enable_view_analytics_panel: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable View Analytics Panel',
    description: 'Show the View analytics tab in the right sidebar.',
    configurable: true,
    defaultState: false,
  },
  enable_two_step_journal_confirmation: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable Two Step Journal Confirmation',
    description:
      'When enabled, you must confirm the journal before you can create a new journal.',
    configurable: isCanaryBuild,
    defaultState: isCanaryBuild,
  },
  enable_send_detailed_object_to_ai: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-send-detailed-object.name',
    description:
      'com.notesgraph.settings.workspace.experimental-features.enable-ai-send-detailed-object.description',
    configurable: true,
    defaultState: true,
  },
  enable_battery_save_mode: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable Battery Save Mode (Require Restart)',
    description:
      'Limit indexing and other compute-intensive tasks on this device, may experience longer loading time and latency in search and other features, in exchange for quietness.',
    configurable: true,
    defaultState: isMobile,
  },
  enable_mobile_database_editing: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_mobile_database_editing',
    displayName: 'Enable Mobile Database Editing',
    description: 'Enable mobile database editing',
    configurable: isMobile,
    defaultState: false,
  },
  enable_pdfmake_export: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'blocksuite',
    bsFlag: 'enable_pdfmake_export',
    displayName: 'Enable PDF Export',
    description:
      'Experimental export PDFs support, it may contain the wrong style.',
    configurable: true,
    defaultState: false,
  },
  enable_debug_console: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Enable Debug Console',
    description:
      'Show an on-screen console to inspect logs, errors, and network requests. Useful for debugging on iOS and Android where browser devtools are unavailable.',
    configurable: isMobile,
    defaultState: false,
  },
  enable_suggest_parent: {
    commit: '90139f5c8c793de8bb232a3889349d1674bb66f8',
    category: 'notesgraph',
    displayName: 'Suggest parent notes',
    description:
      'When a note has no parent, suggest a few likely parent notes to link it under. Also adds a "Set parent…" option to the note menu.',
    configurable: true,
    defaultState: true,
  },
  enable_monitor_run_button: {
    commit: 'dc60a8a1238d18f8c62cf2799e7b38c7f2f3d4a8',
    category: 'notesgraph',
    displayName: 'Run a monitor from its editor',
    description:
      'A Run button in the monitor editor: saves the changes, runs the monitor once and shows what it got.',
    configurable: true,
    defaultState: true,
  },
  enable_monitor_skills: {
    commit: '65316ef3dc21a3fd2f8086fd2a8349512fdda9fe',
    category: 'notesgraph',
    displayName: 'Enable skills on monitors',
    description:
      'Assign skills to an agent monitor by hand: built-in skills or a "Skill: <name>" note.',
    configurable: true,
    defaultState: false,
  },
  enable_capture_hand_off: {
    commit: '56aead484842c04f1ce49cc39745ab83f0807f72',
    category: 'notesgraph',
    displayName: 'Hand a capture to agents',
    description:
      'A "Hand to agent" button on the capture page: starts runs on the captured note with the agents you pick.',
    configurable: true,
    defaultState: true,
  },
  enable_mobile_toolbar_line_actions: {
    commit: '1d976f725c869631fa51fb6892342d11f72b9f2e',
    category: 'notesgraph',
    displayName: 'Line actions on the mobile keyboard toolbar',
    description:
      'Two buttons on the toolbar above the phone keyboard: assign the current line to an agent (near the front, next to the mic), and add an empty line of the same kind after it (at the end).',
    configurable: true,
    defaultState: true,
  },
  enable_add_row_pill: {
    commit: '859df954157f254bc185d6eca6c7b3bc9a64ef1f',
    category: 'notesgraph',
    displayName: 'Add-row pill',
    description:
      'A + pill just before the assign-to-agent pill on a line: adds an empty row of the same kind right after it, at the same level.',
    configurable: true,
    defaultState: true,
  },
  enable_page_chat_on_device: {
    commit: '6714aaa4c3b90be3faa6774a6e17f8782eec81e2',
    category: 'notesgraph',
    displayName: 'Page chat on a device',
    description:
      "Lets a device's Claude Code answer the chat beside a page: it can run commands and find, edit and file notes into folders.",
    configurable: true,
    defaultState: true,
  },
  enable_monitor_view: {
    commit: 'cab0a86b11a5d0ffcf92f62905dc410f8952f5f4',
    category: 'notesgraph',
    displayName: 'Monitor view',
    description:
      "A block's monitor chip opens the monitor's view: its setup, run logs, a chart of its readings, and a chat to ask about the results.",
    configurable: true,
    defaultState: true,
  },
  enable_deploy_with_automations: {
    commit: 'efc80e3e44f72bbab0cdaf255426f159dbeb8354',
    category: 'notesgraph',
    displayName: 'Deploy with automations',
    description:
      "Deploy from the Deployments page and a run's Deploy tab without a model: wf on the ship agent's device merges the pull requests and runs the cloud deploy as automations. Pull requests that don't merge cleanly still go to Claude Code.",
    configurable: true,
    defaultState: false,
  },
  enable_deploy_repo_branches: {
    commit: 'e1a2782c9328023f5840e8742ca03261a7685e07',
    category: 'notesgraph',
    displayName: 'Branches per repo on Deployments',
    description:
      'Set each repo’s base branch (where its pull requests merge) and deploy branch (what prod deploys from) under Repos on the Deployments page. Merges and deploys sent to Claude Code use them, a repo without them is refused rather than guessed as main, and neither branch is ever deleted as a merged branch.',
    configurable: true,
    defaultState: false,
  },
  enable_cmdk_ask_agent: {
    commit: '3e0fe3d5b3c7c10b964ec293f8ac8e89354e84b0',
    category: 'notesgraph',
    displayName: 'Ask the agent from Ctrl-K',
    description:
      'Typing "? your question" in Ctrl-K adds an "Ask the agent" row. It opens AI chat with the question, and the agent searches your notes for learnings and related knowledge before it answers.',
    configurable: true,
    defaultState: true,
  },
  enable_deploy_verify_stuck: {
    commit: '1ac189a91d9bd57a0772fa4d4263ecfa9b653afb',
    category: 'notesgraph',
    displayName: 'Verify not-ready-to-merge tasks with Claude',
    description:
      'A Verify with Claude button on the Not ready to merge section of the Deployments page. Claude Code finds out for each task whether its work landed some other way (a merged PR, redone in another PR, on the base branch), then sets it deployed, merged, done or back to todo, with a note giving the evidence.',
    configurable: true,
    defaultState: true,
  },
  enable_special_tags: {
    commit: '7bdd594f3578a8ad2034071ae4a412c617c121c5',
    category: 'notesgraph',
    displayName:
      'Special tags for journal, AI conversation, calendar and captured notes',
    description:
      'Tags journal pages, AI conversations, calendar event notes and ideas from capture mode with a Journal, AI conversation, Calendar event or Captured idea tag, once each. Journal, conversation and calendar notes are never suggested as parents and stay out of the Inbox and the Duplicates page. All four can be searched with is:journal, is:conversation, is:calendar and is:idea (or left out with -is:). Remove the tag to make a note ordinary again.',
    configurable: true,
    defaultState: true,
  },
  enable_youtube_backup: {
    commit: '0e3b087bab97a093ecbe9ebbeb5f669db18bef37',
    category: 'notesgraph',
    displayName: 'Back up YouTube videos',
    description:
      'A Back up video button on YouTube links and embeds, and "Back up YouTube videos in this note" in Ctrl-K. The server downloads the video (up to 720p) and saves it as a playable attachment under the link, so the note keeps it even if YouTube takes it down.',
    configurable: true,
    defaultState: true,
  },
  enable_release_screen: {
    commit: '7a00b4ac8a7a2aa08726fdc9b2b278a3e7cdb44c',
    category: 'notesgraph',
    displayName: 'Release-centric Deployments screen',
    description:
      'The Deployments page shows what prod runs, the next release (pull requests on the base branch, not yet on the deploy branch), open pull requests and past deploys, read from GitHub by the server. Merge, release, redeploy and roll back from there; a repo settings dialog replaces the inline Repos list.',
    configurable: true,
    defaultState: true,
  },
  enable_calendar_event_details: {
    commit: 'b6b1a53c90ab3f830e5648c7eeb61178bb8a7e6b',
    category: 'notesgraph',
    displayName: 'Meeting links and details on calendar events',
    description:
      'Calendar events on a journal page get a Join button when they have a video-call link (Meet, Zoom, Teams and others). A new note for an event starts with its time, place, meeting link, organizer, attendees, a link back to the event in the calendar, and its description.',
    configurable: true,
    defaultState: true,
  },
  enable_agent_plugins: {
    commit: 'cfcdd8d607d9e3a8b299d0920724a3c7eff740a5',
    category: 'notesgraph',
    displayName: 'Plugins made by agents',
    description:
      'A Made by agents section in Settings → Plugins lists the plugins agents wrote for this workspace with the create_plugin tool. Install one to run it; it reloads with the agent’s latest version each time the app starts.',
    configurable: true,
    defaultState: true,
  },
  enable_generate_note_title: {
    commit: 'cdb337312aef60dcd28e8de126120bac6c3df84f',
    category: 'notesgraph',
    displayName: 'Generate a title for untitled notes',
    description:
      'An untitled note gets a Generate title item in its … menu (the page header and the notes list). The AI you chose in Settings (cloud or on-device) reads the note and gives it a short title.',
    configurable: true,
    defaultState: true,
  },
  enable_run_review: {
    commit: '25ef8b1a2b8f8f041fd61b78eb22d712fcc2a79b',
    category: 'notesgraph',
    displayName: 'Review recent runs',
    description:
      'A Review recent runs button on the Agents page starts a Claude Code agent on the server that reviews the last few days of agent runs: whether each run’s pull request merged and is live, which runs failed or stopped early and why, work left unpushed, and runs that repeat each other. It writes the review, with a to-do per follow-up, in a Run reviews note.',
    configurable: true,
    defaultState: true,
  },
  enable_sidebar_sessions: {
    commit: 'cdae45785c0fd97c42de1dd6029f8f12d65b98fa',
    category: 'notesgraph',
    displayName: 'Sessions in the sidebar',
    description:
      'A Sessions section in the sidebar, closed until opened, lists the agent runs and terminal sessions going now; each opens on the Agents page. Its + starts a new one: a terminal session or an agent run, in a project (a repo folder registered on a machine) and on the machine picked.',
    configurable: true,
    defaultState: true,
  },
  enable_sidebar_layout_editor: {
    commit: '84fb730b64bfa6b49035deaf00f64aae225d7bb7',
    category: 'notesgraph',
    displayName: 'Sidebar layout editor',
    description:
      "Settings → Appearance gets an editor for the sidebar in place of the section switches: drag sections and links into order, make sections of your own with the pages and links you pick, and remove what you don't use. The layout is saved per workspace and syncs to your other devices.",
    configurable: true,
    defaultState: true,
  },
  enable_sidebar_top_sections: {
    commit: 'f6a54976451cfea15a9c87e2fa96ff9b7bbb14ca',
    category: 'notesgraph',
    displayName: 'Sections in the top links',
    description:
      'The sidebar layout editor can add sections inside the top links: a named, collapsible group of links and pages that sits among them, in the part of the sidebar that does not scroll.',
    configurable: true,
    defaultState: true,
  },
  enable_whatsapp_view: {
    commit: '03f65f6176c2a16e511d4840813458061d5f3caa',
    category: 'notesgraph',
    displayName: 'WhatsApp view',
    description:
      "Virtual views can add WhatsApp: the chats from WhatsApp for Mac on one of your wf devices, read read-only and sealed for this browser on the way. A chat's messages are read when you open it and are not stored, unless you sync that chat to a note.",
    configurable: true,
    defaultState: true,
  },
  enable_whatsapp_notes: {
    commit: '04e7bb1c21e328eaee4f018d70b4433ea2053688',
    category: 'notesgraph',
    displayName: 'WhatsApp chats as notes',
    description:
      'A chat in the WhatsApp view can sync to a note named "WhatsApp: <chat>": its whole history on the Mac, then new messages as they come. Off for every chat until you turn it on. The note is stored on the server like any other note, so the messages are not sealed there.',
    configurable: true,
    defaultState: true,
  },
  enable_sidebar_search: {
    commit: '2f7113534161c31e27609ff36629c7a68dd775a5',
    category: 'notesgraph',
    displayName: 'Search in the sidebar',
    description:
      'A Search button at the top of the left menu, beside New page, on web and desktop. It opens the same search as Ctrl/Cmd+K.',
    configurable: true,
    defaultState: true,
  },
  enable_plans: {
    commit: '500da688a4ee57216b268a53625001c1ccfcdfb4',
    category: 'notesgraph',
    displayName: 'Plans: several agents on one task',
    description:
      'A plan has several agents work one task, each in a role (researcher, story writer, planner, builders, verifier, validator), and stops at its gates for you. A line\'s "Assign to agent" menu starts one on the line; the Agents page lists plan runs with their steps, and their gates and questions sit under Needs you.',
    configurable: true,
    defaultState: true,
  },
  enable_note_edit_proposals: {
    commit: 'a5d513f87b81e8a2b5d2191b30d042760e661b1e',
    category: 'notesgraph',
    displayName: 'Approve and undo bulk edits to notes',
    description:
      'Agents and automations propose title, text, link and trash edits to many notes at once. The Agents page shows each proposal under Needs you, where you pick which edits to make, and keeps a list of the edits made, which you can undo one by one or all at once.',
    configurable: true,
    defaultState: true,
  },
  enable_plan_cost_estimate: {
    commit: '6a453e84277b86a33a508d473b2c3faa42169e0c',
    category: 'notesgraph',
    displayName: 'Plans: cost estimate before a run starts',
    description:
      "Starting a plan from a line's menu first shows what a run is likely to cost, from what its roles cost in past runs and what past runs of the plan cost in all. Start or cancel from there.",
    configurable: true,
    defaultState: true,
  },
  enable_automation_tools: {
    commit: '9f29450c2ef7064dca12dfc8fa379020162e1cd0',
    category: 'notesgraph',
    displayName: 'Tools an automation needs',
    description:
      'An automation written in JavaScript with sh lists the commands it needs on its device (yt-dlp, ffmpeg...) and how to install each. Saving it, or "Check tools" in its menu, checks the device and asks before installing what is missing; a run on a device missing one stops at once and names it.',
    configurable: true,
    defaultState: true,
  },
  enable_automation_run_fix: {
    commit: '2efb95e76bc8bf2ed3ed333ce6619e3872cc278d',
    category: 'notesgraph',
    displayName: 'Fix it on a failed automation run',
    description:
      'A failed or timed-out run in an automation\'s Runs list gets a "Fix it" button: its error, log, input and the automation\'s code become a to-do in Fix-ups, and the Fix it agent starts on it on the device the run was on. It asks before anything risky.',
    configurable: true,
    defaultState: true,
  },
  enable_automation_hand_off: {
    commit: '15ea880d66d1285914149cf2c293bb226c23529f',
    category: 'notesgraph',
    displayName: 'Run automations from Ctrl+K, a line and capture',
    description:
      'Each automation that is on and deployed shows as "Run automation: …" in the Cmd/Ctrl+K palette of a note, in a line\'s "Assign to agent" menu, and in the capture page\'s hand-off list beside the agents. It gets the note, the blocks and their text as its input.',
    configurable: true,
    defaultState: true,
  },
  enable_verify_buttons: {
    commit: 'ae10a4cf03ecbae78ca38c80755d73ab1155a5ec',
    category: 'notesgraph',
    displayName: 'Verify runs, branches and pull requests',
    description:
      'A Verify button on an agent run\u2019s log and on each pull request on the Deployments page, plus a box there to verify any branch. It starts a Claude Code agent on the server that checks the work exists, builds, passes its tests and does what its task asked, and writes its verdict in a Verifications note. It changes nothing.',
    configurable: true,
    defaultState: true,
  },
  enable_discover_relevance: {
    commit: 'f16427995195796d78b0cb737448ed5a9fe50f19',
    category: 'notesgraph',
    displayName: 'Not interesting, and why this story',
    description:
      'On Discover, a story can be marked Not interesting: it is hidden, saved to your account so every device hides it, and stories much like it are hidden too while ones a little like it, or from a topic you keep dismissing, move lower. Why this? on each story says where it came from: a topic you picked, an interest you added, a tag or words in your notes, a broader area, something new, or a folder.',
    configurable: true,
    defaultState: true,
  },
  enable_discover_save_article: {
    commit: '796ba324c1692db8e755ae13ac6a7e78cabeeb17',
    category: 'notesgraph',
    displayName: 'Save the article, not only its link',
    description:
      'On Discover, Save as note puts the article’s text under its link, with its headings, lists and links. A story whose page can’t be read as an article is saved as its link, as before.',
    configurable: true,
    defaultState: true,
  },
  enable_approve_all_button: {
    commit: 'f17ba6aafbf71b846c6e42b258c1055fbe8550a7',
    category: 'notesgraph',
    displayName: 'Approve all under Needs you',
    description:
      'An Approve all button in the Agents page\u2019s Needs you section approves every permission request the waiting runs have open, after a confirm naming how many and which tools. Questions that need an answer are left alone, and what the runs ask next still waits for you.',
    configurable: true,
    defaultState: true,
  },
  enable_move_run_to_cloud: {
    commit: 'c63f2516ddf7d19058457b7b64368495069cb557',
    category: 'notesgraph',
    displayName: 'Continue a device run in the cloud',
    description:
      'A Continue in the cloud button on the log of a run going on a device (your laptop, say), or one that failed there. The run moves to the server\u2019s runner and goes on from the last checkpoint its device sent: the files it changed, its branch and its conversation. Use it before you shut the laptop, or after: a run whose device went quiet moves from what it sent last. The run keeps its place in the list, and its log goes on in the same window.',
    configurable: true,
    defaultState: true,
  },
  enable_push_policy: {
    commit: '97cbeecf31b3234c4e22c9bed810eec843f79a58',
    category: 'notesgraph',
    displayName: 'Quiet hours and a daily limit for phone pushes',
    description:
      'Settings \u2192 Notifications gets a Phone notifications section: quiet hours and a daily limit for pushes other than questions. What waits arrives as one push when the quiet hours end. Questions from runs and critical machine alerts always come straight through. The server already drops a push that repeats one from the last 72 hours unless it got more severe.',
    configurable: true,
    defaultState: true,
  },
  enable_run_rating: {
    commit: '1353d863dea12f3109866cb631b132178ef63d5f',
    category: 'notesgraph',
    displayName: 'Rate agent runs',
    description:
      'An ended device run\u2019s log asks "How did this run go?" with Good and Not right, and a line on what was wrong. wf learn reads a Not right as a complaint about how agents work, next to re-runs and cancels.',
    configurable: true,
    defaultState: true,
  },
  enable_journal_weather: {
    commit: 'e624cdb84fa7cc337f87f998dfa4cb11a4525362',
    category: 'notesgraph',
    displayName: 'Weather on the journal',
    description:
      'A journal page can show its day\u2019s weather as a sky across the top that fades into the page, and the phone widget shows it beside the date. Turn it on and pick the place under Settings, Appearance. The forecast comes from Open-Meteo; only the place is sent to it.',
    configurable: true,
    defaultState: true,
  },
  enable_skill_library: {
    commit: '532952c72c9e377116c1e0fd8aa1aa28f16019d0',
    category: 'notesgraph',
    displayName: 'Skill library',
    description:
      'Settings \u2192 Skill library: import Claude Code skills and agents from a GitHub repository. Each one is analyzed when it is imported for the programs it runs, where it can run and the permissions it will ask for, so you can install what it needs on a device ahead of time and approve its permissions once. Agents are given library skills in the agent editor.',
    configurable: true,
    defaultState: true,
  },
  enable_sgf_go_board: {
    commit: '55ce7a8ce450947530013a5dc8b4ee3489b7c777',
    category: 'notesgraph',
    displayName: 'Go boards from SGF',
    description:
      'A code block marked sgf shows its Go game record as a board you can step through and edit; edits on the board change the SGF. A .sgf file dropped or uploaded into a page becomes such a block.',
    configurable: true,
    defaultState: true,
  },
  enable_agent_skills_everywhere: {
    commit: '06a34dc34b880088d100313c2aacc8efb54c925a',
    category: 'notesgraph',
    displayName: 'Skills for every agent',
    description:
      'The agent editor offers skills whatever the agent runs on, not only Claude Code. An agent on the on-device model, the server copilot or Research reads its skills as text in its prompt: it follows their instructions but can\u2019t run their scripts, and the on-device model takes only about 6,000 characters of them.',
    configurable: true,
    defaultState: true,
  },
  enable_streaming_dictation: {
    commit: 'b080e33301e0b112a639e5c1c33855f4e38038c4',
    category: 'notesgraph',
    displayName: 'Streaming dictation',
    description:
      'Capture and voice tasks listen with a speech model that writes words as you say them and expects your commands and the names in your notes. English, on this phone, works offline. The next time you open Capture it offers the model to download (169 MB); until then dictation works as before.',
    configurable: isAndroid,
    defaultState: false,
  },
  enable_project_board: {
    commit: '7c35feb38b03c7749846d1ff3bd7607b4d4b94cc',
    category: 'notesgraph',
    displayName: 'Board and Gantt chart for every project',
    description:
      'Every project in the sidebar has a Board and Gantt chart page, filled from the tasks in its notes and under its heading in your journal. The board has a lane for each status the tasks use. The Gantt chart takes a task\u2019s dates from its Scheduled, Deadline, Started and Closed stamps, or from the day it was written; dragging a bar plans the task.',
    configurable: true,
    defaultState: true,
  },
  // Not to be on by default before the terms of service carry the use
  // restrictions of the voice's licence (Open RAIL-M, paragraphs 4a and 5).
  enable_read_aloud: {
    commit: '42c9e49ede811695456fd13259941576400f64e7',
    category: 'notesgraph',
    displayName: 'Read aloud',
    description:
      'The menu of a note offers to read it aloud, with a voice that runs on this phone. English, works offline. The first time, it asks before downloading the voice (145 MB).',
    configurable: isAndroid,
    defaultState: false,
  },
  enable_ask_from_notification: {
    commit: '9d7b32bace755d8930a4d7d2fa6ef274198dcd54',
    category: 'notesgraph',
    displayName: 'Ask from a permission notification',
    description:
      'The Ask button on a permission notification opens a chat with a fork of the run: it knows the run’s task and what it has done so far, has the run’s permissions, and leaves the run waiting. Allow or deny below the chat. Turned off, Ask opens the run’s log instead.',
    configurable: true,
    defaultState: true,
  },
  enable_demo_mode: {
    commit: '48fb1c44355212ab9704df89b4c4e78f2fcc7aac',
    category: 'notesgraph',
    displayName: 'Demo mode for recording',
    description:
      'Open the app with ?demo=1 to record it: it opens a local Demo workspace of made-up notes, lays the app out for 1920×1080 at a 125% browser zoom, and keeps the account email, avatar and other workspace names off screen. ?demo=0 turns it off.',
    configurable: true,
    defaultState: true,
  },
  enable_agent_model_settings: {
    commit: 'a17e50920c4763aa9fe108362fbf6b4a9b6fe650',
    category: 'notesgraph',
    displayName: 'Model and effort settings for agent runs',
    description:
      'Settings → Agents lists each kind of agent run (research, code, notes chores and so on) with the Claude model and effort it starts on, and lets you change them. Turned off, runs still use the defaults and any #model or #effort in a note.',
    configurable: true,
    defaultState: true,
  },
  enable_video_maker: {
    commit: '5824d0bc583641d2212304d6fdb3934d831b12dd',
    category: 'notesgraph',
    displayName: 'Video maker agent',
    description:
      "Adds the Video maker to the agent templates and to the harnesses a remote agent can run: it makes a short video from a note's brief with HyperFrames on your Mac, records the web app in demo mode and wf in a terminal, and sends each preview to your phone to approve.",
    configurable: true,
    defaultState: false,
  },
  enable_note_timeline: {
    commit: '591dda10f88330cfe192b9a779101eeda57ec80e',
    category: 'notesgraph',
    displayName: 'Timeline of a note',
    description:
      'The right side panel of a note has a Timeline tab: the facts in the note that carry a date ("as of 2026-10-02"), the values they had before, and what the notes linking to it say about it, oldest first. Journals don\u2019t have one.',
    configurable: true,
    defaultState: true,
  },
  enable_web_search_view: {
    commit: '2e9f910afdbc7aa6a1f93aca08cc65e1486c347b',
    category: 'notesgraph',
    displayName: 'Web search view',
    description:
      'Virtual views can add a Web search: a saved search for news that runs about twice a day while the app is open and asks for what was published since the last run. On Discover, each topic can be switched to it, so its stories come with the publisher\u2019s own link and the matching passages instead of from Google News. It uses the server\u2019s Exa key, and each run is billed to it.',
    configurable: true,
    defaultState: true,
  },
  enable_specs_page: {
    commit: '03b3a26c085faa1154f2b70fa2c4d27ca199b425',
    category: 'notesgraph',
    displayName: 'Specs page',
    description:
      'A Specs link in the sidebar opens the specs of the release the server runs: what each part of NotesGraph does, one page per capability, shown as read-only notes.',
    configurable: true,
    defaultState: true,
  },
  enable_cuts_tab: {
    commit: '55555a30ebbe3500716be2a0ee9b74181097d67a',
    category: 'notesgraph',
    displayName: 'Cuts tab on video runs',
    description:
      'A run that sent back a cut list (edl.json) has a Cuts tab: one card per cut with its thumbnail, source, in and out points, beat and reason. Pressing a card plays that part of the preview.',
    configurable: true,
    defaultState: true,
  },
} satisfies { [key in string]: FlagInfo };

// oxlint-disable-next-line no-redeclare
export type NOTESGRAPH_FLAGS = typeof NOTESGRAPH_FLAGS;
