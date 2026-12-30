# Topic Graph (DSH plugin)

Turns Q&A from local DeepSeek Harness (DSH) sessions into a browsable session relation graph and topic network. This is a local, privacy-first DSH plugin. Source is hosted on GitHub and the package is not yet published to npm.

- Plugin version: 0.1.0 (see `package.json`)
- Compatibility: DSH `0.4.0-rc.1` (`engines.dsh` is `^0.4.0-rc.1`)
- UI languages: Simplified Chinese, English

## Features

- **Session relation graph** shows related sessions as nodes; the **topic network** groups sessions by topic. You can switch between graph and list views.
- **Three kinds of relations**: shared topics (derived from topics), explicit relations (subagent, side chat, rewind, fork, reference, and similar links recorded in sessions), and manual links (added by you, with an optional label and note).
- **Q&A summaries and originals**: the index stores a summary for each Q&A turn; the original question and answer are read from the local session on demand.
- **Manual and batch updates**: update one session with "Update with model", or choose several sessions under "Batch update…".
- **Job control**: pause, resume, or cancel an update job; see progress, success/failure counts, and error details. When the model reports usage, the job shows total tokens (input, cache read, cache write, output), and each session detail shows its last update usage. Some free proxies omit usage; in that case the UI says the model or proxy did not report it.
- **Search and filters**: search sessions, Q&A, and topics; filter by session, workspace, archive state, session type, time range, and relation type. Picking a single session switches to the topic network so that session's question/topic associations are easier to inspect.
- **Topic maintenance**: rename topics, merge topics (cannot be undone), and ignore or restore shared-topic relations.
- **Session and data maintenance**: exclude or include sessions, remove one session's graph data, or clear all data. None of these delete the original sessions.
- **Open original sessions**: open a session, or use "Open and locate" for a specific Q&A turn and show its original text.

## Installation

Requires DSH `0.4.0-rc.1`.

1. Download the repository ZIP from GitHub and extract it, or clone it:

   ```powershell
   git clone https://github.com/1401584445/dsh-plugin-topic-graph.git
   ```

2. Open DSH's **Plugins** page.
3. Choose add plugin / local directory and select the extracted or cloned repository directory (the one containing `package.json`).
4. Enable the plugin as prompted on the page.

The repository ships the built `client.js`, so end users do not need to run `pnpm install` or `pnpm build`. The package is not yet published to npm; do not install it from npm. Install and enable it through DSH's Plugins page; do not edit profile configuration files by hand.

## Usage

### Opening the panel

- Use **Topic Graph** in the left sidebar.
- Use the **Open Topic Graph** shortcut in the current session's header; it opens the panel focused on the current session.

### First update

The index starts empty and extraction is triggered manually:

1. Select a session in the list or graph (or open Topic Graph from the session header shortcut to focus the current session).
2. Click **Update with model** in the toolbar to update the selected session with model extraction, or click **Batch update…**.
3. In the batch dialog, select the sessions to update (unarchived sessions are selected by default, except already-indexed sessions marked **No Q&A**; use **Select unarchived** / **Clear selection**), choose **Model extraction** or **Keyword extraction**, and click **Start update** to confirm.

Batch update leaves already-indexed **No Q&A** sessions unchecked by default, and **Select unarchived** follows the same rule; you can still check any row by hand. Zero-Q&A sessions remain in the list for maintenance but are not graph nodes unless a manual link seeds them. Explicit relations are drawn only between sessions that are already graph participants; manual links can still connect unindexed sessions.

Updates only run after you click; nothing updates automatically as sessions change, and no model is called in the background. The index survives a DSH restart. After switching DSH backends or pages, reopen the Topic Graph panel.

The graph canvas supports drag-to-pan on empty space, mouse-wheel zooming centered on the pointer, and the **+**, **−**, and **Fit to view** buttons in the top-right corner (hovering empty canvas space shows the gesture hint). Press and drag any node to reposition it and keep nodes, labels, or edges from overlapping; manual positions remain for the current canvas session and reset to the automatic layout when the graph data changes or the panel is reopened.

### Extraction methods

- **Model extraction** uses DSH's currently configured default model. It sends the **question text and final answer text of completed turns** (plus the vocabulary of existing topic names) to the configured model provider, which returns summaries and topics. Questions and answers are each truncated to 6,000 and 12,000 code points; whether a Q&A was truncated is stored as a per-Q&A `truncated` flag. Only fully completed Q&A turns are processed; in-progress, errored, aborted, interrupted, or length-capped turns are skipped and listed under "Skipped turns".
- **Keyword extraction** groups Q&A locally by keyword and makes no model calls. It is faster, but produces only simple keywords and brief summaries, with coarser topics and lower quality.
- **When no model is available**: the model option in the batch dialog is disabled and keyword extraction is selected by default; the page shows a "No model is available" notice with a **Retry with keyword extraction** button. "Update with model" always uses model extraction and never silently downgrades; if no model is available, click the button in the notice to explicitly retry with keywords.

### Job progress and results

An update job shows progress, success/failure counts, and its current phase, with **Pause**, **Resume**, and **Cancel job** controls. Failed items appear under "Error details", and each failed session offers **Retry with keyword extraction**.

Pause is cooperative and applies at session boundaries: a pause requested during a long session takes effect only after that session finishes. Cancelling aborts the current work and keeps sessions that were already committed.

### Viewing and maintenance

- The details panel shows information for the selected session, topic, or relation. Q&A entries offer **Show original** / **Hide original** and **Open and locate** for the matching turn in the original session.
- Relation details let you ignore or restore shared-topic relations and add, edit, or remove manual links.
- Topic details let you rename a topic or merge it into another. Merging moves all sessions, Q&A, and aliases from the source topic to the target and cannot be undone.
- Session details let you exclude or include a session, or remove that session's graph data.
- Toolbar **More** → **Clear all data** deletes the whole index. Removing graph data and clearing all data never delete the original sessions, and cannot be undone.
- On narrow windows (about 760px wide or less), the panel defaults to the list view for legibility; use the **List** / **Graph** toggle to switch to the graph.

## Privacy and data

- Data is processed only when you manually start an update; there are no background model calls and no background polling for session changes. Job status is polled only while an update is active.
- Model extraction sends only the question text and final answer text of completed, successful turns (truncated to 6,000 / 12,000 code points), plus the existing topic names vocabulary used to reuse names. It does not send thinking/reasoning, tool calls, attachments, your sessions' system prompts, or full session transcripts. The plugin does send its own static extraction instruction prompt, which contains no session data.
- Keyword extraction runs entirely on this machine and makes no model requests.
- The index is stored only on this machine. It is written to `<DSH_PROFILE_DIR>/plugin-data/topic-graph/index.json` when `DSH_PROFILE_DIR` is set; otherwise to `$DSH_HOME/topic-graph/index.json` when `DSH_HOME` is set; otherwise to the DSH default home at `~/.dsh/topic-graph/index.json`. The current DSH Desktop Host process does not set these environment variables, so it uses the default path.
- The index does not store full Q&A originals. It includes session IDs and titles, Q&A summaries, topics (names, descriptions, aliases), message IDs and sequence numbers, timestamps, extraction and generation metadata, per-Q&A content hashes and truncation flags, session content fingerprints and event counters, skipped turns and reasons, explicit relation records, manual-link labels/notes, ignored shared-topic pairs, excluded session IDs, and bounded, sanitized last-attempt errors; this list is not exhaustive. Original text is read from local session data only when you expand it or locate a turn.
- The index does not store model credentials or API keys; it does store session titles, summaries, and notes, so protect the index file like your session data.
- There is no export, cloud sync, or cross-device sharing; data stays on this machine.
- You can remove a session's graph data, exclude a session, or clear all data from the UI. To delete plugin data completely, close DSH and remove the topic-graph data directory that applies to the path above: `<DSH_PROFILE_DIR>/plugin-data/topic-graph`, `$DSH_HOME/topic-graph`, or `~/.dsh/topic-graph`.

## Limitations

- The first version has no automatic updates and no export/import.
- Long questions and answers are truncated to 6,000 / 12,000 code points before extraction; the excess is not used for extraction, and affected Q&As are marked `truncated`.
- Ordinary forks are not linked automatically unless the source session ID was recorded in the session; explicit relations rely on source information and session references recorded in sessions.
- Exact scrolling and highlighting for "Open and locate" are best effort. If locating fails, the plugin shows a notice and expands the Q&A original in the graph instead of jumping precisely.
- Keyword fallback produces simple keywords only; configure a model and update again for better summaries and topics.
- The graph canvas shows at most 150 nodes and 300 edges; when limited, a notice appears and you can narrow the view with search or filters.
- The UI supports Chinese and English; some Host job error details may still be in Chinese even when the UI is English.
- Multi-device sync, team sharing, and collaboration are not supported. Index location follows the data-path precedence above: a configured profile or home directory can separate data, while profiles that fall back to the default `~/.dsh` share that index.

## Development

Requires Node.js (verified on Node 24.22.3) and pnpm 11 (verified on pnpm 11.28.5). `pnpm-workspace.yaml` allows esbuild's install script through `allowBuilds`; keep that configuration. The only development dependency is esbuild 0.28.2.

```powershell
pnpm install
pnpm build
pnpm test
pnpm check
```

- `pnpm build` runs `node scripts/build-client.mjs` and regenerates `client.js` at the repository root from `src/client/main.jsx` with esbuild. React stays external and is not bundled into `client.js`; the build is not minified and emits no source map.
- `pnpm test` runs `node --test`, covering pure logic, manifest, and style tests plus a smoke test of the generated client bundle.
- `pnpm check` runs `node scripts/check-manifest.mjs` to validate the package manifest, required files, and `files` coverage, then runs `node --test` for the full test suite.
- You can also run `node scripts/build-client.mjs` or `node scripts/check-manifest.mjs` on their own.

`client.js` at the repository root is a build artifact, but it is committed so local installation can use it directly; consumers do not need development dependencies or a build step. After changing `src/client`, rerun `pnpm build` and commit the updated `client.js`. `pnpm check` validates the generated marker, module ID, external dependencies, and `files` coverage; it does not create or inspect a packed tarball. The automated checks do not launch DSH; UI behavior should be verified in DSH after installing the plugin.
