// Topic Graph page styles.
//
// Every color is derived from a DSH theme alias token, so the panel follows the
// host's light and dark themes automatically. Primary buttons and selected
// states paint with the brand token and use the base background as their
// foreground, which is how the host keeps contrast in both themes.
//
// All selectors are scoped to `.tg-page` (or to tg- classes inside it). The
// stylesheet is rendered by TopicGraphPage inside the page root and is removed
// with the component, so nothing leaks into the host application.

export const graphStyles = `
/* ---------- Page shell ---------- */

.tg-page,
.tg-page *,
.tg-page *::before,
.tg-page *::after {
  box-sizing: border-box;
}

.tg-page {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 16px 20px 20px;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  text-align: start;
}

/* ---------- Loading / error states and empty states ---------- */

.tg-page .tg-state {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 200px;
  padding: 32px 16px;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-state p {
  margin: 0;
}

.tg-page .tg-loading p {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-load-error {
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
}

.tg-page .tg-state-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-state-detail {
  max-width: 520px;
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.tg-page .tg-empty {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 220px;
  min-width: 0;
  padding: 28px 20px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  text-align: center;
}

.tg-page .tg-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 420px;
  min-width: 0;
}

.tg-page .tg-empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}

.tg-page .tg-empty-body {
  margin: 0;
  max-width: 360px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}

.tg-page .tg-empty-hint {
  margin: 0;
  padding: 14px 4px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}

.tg-page .tg-muted {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}

.tg-page .tg-inspector-hint {
  padding: 4px 2px;
}

/* ---------- Buttons ---------- */

.tg-page .tg-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 0 0 auto;
  height: 30px;
  margin: 0;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0;
  text-align: center;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
}

.tg-page .tg-button:hover:not(:disabled) {
  border-color: var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-layer-2));
}

.tg-page .tg-button:active:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-2));
}

.tg-page .tg-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tg-page .tg-button-primary {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
}

.tg-page .tg-button-primary:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-bg-base));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-bg-base);
}

.tg-page .tg-button-primary:active:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 78%, var(--dsw-alias-bg-base));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 78%, var(--dsw-alias-bg-base));
}

.tg-page .tg-button-secondary {
  border-color: var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-button-secondary:hover:not(:disabled) {
  border-color: var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-button-secondary:active:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-2));
}

.tg-page .tg-button-danger {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-layer-2));
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 74%, var(--dsw-alias-label-primary));
}

.tg-page .tg-button-danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 50%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 13%, var(--dsw-alias-bg-layer-2));
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 82%, var(--dsw-alias-label-primary));
}

.tg-page .tg-button-danger:active:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, var(--dsw-alias-bg-layer-2));
}

.tg-page .tg-button-small {
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 12px;
}

/* ---------- Toolbar: title, tabs, actions, menu ---------- */

.tg-page .tg-toolbar {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.tg-page .tg-toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-width: 0;
}

.tg-page .tg-title {
  flex: 0 0 auto;
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
}

.tg-page .tg-view-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  min-width: 0;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
}

.tg-page .tg-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  margin: 0;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.tg-page .tg-tab:hover:not(.tg-tab-active) {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, transparent);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-tab-active,
.tg-page .tg-tab-active:hover {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
  font-weight: 600;
}

.tg-page .tg-view-tabs .tg-list-toggle {
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 12.5px;
}

.tg-page .tg-list-toggle[aria-pressed='true'],
.tg-page .tg-list-toggle[aria-pressed='true']:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 34%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-inline-start: auto;
}

.tg-page .tg-loading-inline {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}

.tg-page .tg-more {
  position: relative;
  display: inline-flex;
}

.tg-page .tg-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 184px;
  padding: 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
}

.tg-page .tg-menu-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  margin: 0;
  padding: 6px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.4;
  text-align: start;
  white-space: nowrap;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, color 120ms ease;
}

.tg-page .tg-menu-item:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent);
}

.tg-page .tg-menu-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tg-page .tg-menu-item-danger {
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 76%, var(--dsw-alias-label-primary));
}

.tg-page .tg-menu-item-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
}

/* ---------- Search and filters ---------- */

.tg-page .tg-search {
  flex: 1 1 260px;
  min-width: 0;
  max-width: 520px;
  height: 32px;
  margin: 0;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.tg-page .tg-search::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 0.75;
}

.tg-page .tg-search:hover:not(:focus) {
  border-color: var(--dsw-alias-border-l2);
}

.tg-page .tg-search:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, var(--dsw-alias-border-l1));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
}

.tg-page .tg-search:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
  box-shadow: none;
}

.tg-page .tg-search-error {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, var(--dsw-alias-label-primary));
  overflow-wrap: anywhere;
}

.tg-page .tg-search-hint {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}

.tg-page .tg-filters {
  align-items: flex-end;
  gap: 8px 10px;
}

.tg-page .tg-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  margin: 0;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-field-label {
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-filter-field {
  flex: 0 1 140px;
  min-width: 112px;
}

.tg-page .tg-select,
.tg-page .tg-input,
.tg-page .tg-textarea {
  width: 100%;
  min-width: 0;
  margin: 0;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.tg-page .tg-select {
  height: 32px;
  padding: 0 8px;
  cursor: pointer;
}

.tg-page .tg-select option {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-input {
  height: 32px;
  padding: 0 10px;
}

.tg-page .tg-textarea {
  display: block;
  min-height: 76px;
  padding: 7px 10px;
  line-height: 1.55;
  resize: vertical;
}

.tg-page .tg-select:hover:not(:disabled),
.tg-page .tg-input:hover:not(:disabled),
.tg-page .tg-textarea:hover:not(:disabled) {
  border-color: var(--dsw-alias-border-l2);
}

.tg-page .tg-select:focus,
.tg-page .tg-input:focus,
.tg-page .tg-textarea:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, var(--dsw-alias-border-l1));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
}

.tg-page .tg-select:focus-visible,
.tg-page .tg-input:focus-visible,
.tg-page .tg-textarea:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
  box-shadow: none;
}

.tg-page .tg-select:disabled,
.tg-page .tg-input:disabled,
.tg-page .tg-textarea:disabled {
  opacity: 0.55;
  cursor: not-allowed;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, var(--dsw-alias-bg-base));
}

.tg-page .tg-edge-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
  margin: 0;
  padding: 5px 10px 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 9px;
}

.tg-page .tg-filter-label {
  padding: 0 4px;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}

.tg-page .tg-check,
.tg-page .tg-radio {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 24px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.35;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}

.tg-page .tg-check {
  white-space: nowrap;
}

.tg-page .tg-check input,
.tg-page .tg-radio input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}

.tg-page .tg-check input:disabled,
.tg-page .tg-radio input:disabled {
  cursor: not-allowed;
}

.tg-page .tg-clear-filters {
  margin-inline-start: auto;
}

/* ---------- Badges and chips ---------- */

.tg-page .tg-badges {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
}

.tg-page .tg-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  max-width: 100%;
  margin: 0;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 80%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  letter-spacing: 0;
  white-space: nowrap;
  vertical-align: middle;
}

.tg-page .tg-badge-status.tg-status-success {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 62%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-status.tg-status-partial {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 13%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-status.tg-status-failed {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-status.tg-status-empty {
  border-color: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 12%, transparent);
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-badge-status.tg-status-not-generated {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-badge-stale {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-excluded {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 12%, transparent);
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-badge-archived {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-badge-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-generated {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-badge-edge {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-edge-badge-shared {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-edge-badge-explicit {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-edge-badge-manual {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 11%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 62%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-job.tg-job-status-running {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-badge-job.tg-job-status-paused {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-job.tg-job-status-done {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 62%, var(--dsw-alias-label-primary));
}

.tg-page .tg-badge-job.tg-job-status-cancelled {
  border-color: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 12%, transparent);
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-chip-list {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 6px;
  min-width: 0;
}

.tg-page .tg-chip-list-small {
  gap: 4px;
}

.tg-page .tg-chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  margin: 0;
  padding: 2px 9px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 75%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, transparent);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.5;
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
  vertical-align: middle;
}

.tg-page .tg-chip-small {
  padding: 1px 8px;
  font-size: 11px;
  line-height: 1.45;
}

.tg-page .tg-chip-static {
  cursor: default;
}

.tg-page .tg-chip-button {
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.tg-page .tg-chip-button:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
}

.tg-page .tg-chip-button:active {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
}

/* ---------- Banners, notices, job progress ---------- */

.tg-page .tg-banner {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-width: 0;
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-inline-start: 3px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 1.5;
}

.tg-page .tg-banner-text {
  flex: 1 1 220px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tg-page .tg-banner-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, var(--dsw-alias-border-l1));
  border-inline-start-color: var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-banner-error {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, var(--dsw-alias-border-l1));
  border-inline-start-color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-notice {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-width: 0;
  padding: 8px 8px 8px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-inline-start: 3px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 1.5;
}

.tg-page .tg-notice-text {
  flex: 1 1 220px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tg-page .tg-notice-info {
  border-inline-start-color: var(--dsw-alias-state-idle-primary);
}

.tg-page .tg-notice-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, var(--dsw-alias-border-l1));
  border-inline-start-color: var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-notice-error {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, var(--dsw-alias-border-l1));
  border-inline-start-color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-notice-close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, color 120ms ease;
}

.tg-page .tg-notice-close:hover {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-job {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 1.45;
}

.tg-page .tg-job-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 9px;
  min-width: 0;
}

.tg-page .tg-job-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-job-mode {
  padding: 1px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 70%, transparent);
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  white-space: nowrap;
}

.tg-page .tg-job-counts {
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tg-page .tg-job-usage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.tg-page .tg-job-usage-label {
  color: var(--dsw-alias-label-secondary);
  font-weight: 600;
}

.tg-page .tg-job-usage-detail {
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-job-phase {
  margin-inline-start: auto;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}

.tg-page .tg-job-dismiss {
  margin-inline-start: auto;
  min-width: 0;
  padding-inline: 8px;
}

.tg-page .tg-progress {
  position: relative;
  flex: none;
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
}

.tg-page .tg-progress-bar {
  height: 100%;
  border-radius: inherit;
  background: var(--dsw-alias-brand-primary);
  transition: width 180ms ease;
}

.tg-page .tg-job-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-job-current {
  flex: 1 1 180px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tg-page .tg-job-pending {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
  font-weight: 500;
}

.tg-page .tg-job-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-inline-start: auto;
}

.tg-page .tg-job-errors {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding-top: 8px;
  border-top: 1px dashed var(--dsw-alias-border-l1);
}

.tg-page .tg-job-errors-title {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, var(--dsw-alias-label-primary));
}

.tg-page .tg-job-error-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 132px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  min-width: 0;
}

.tg-page .tg-job-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 24%, var(--dsw-alias-border-l1));
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 6%, var(--dsw-alias-bg-layer-2));
  font-size: 12px;
}

.tg-page .tg-job-error-session {
  min-width: 0;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}

.tg-page .tg-job-error-message {
  flex: 1 1 160px;
  min-width: 0;
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 68%, var(--dsw-alias-label-primary));
  overflow-wrap: anywhere;
}

.tg-page .tg-job-error .tg-button {
  margin-inline-start: auto;
}

/* ---------- Body, main column, list view ---------- */

.tg-page .tg-body {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  flex: 1 1 0;
  gap: 16px;
  min-width: 0;
  min-height: 0;
}

.tg-page .tg-main {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}

.tg-page .tg-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  margin: 0;
  padding: 2px 4px 2px 2px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent) transparent;
}

.tg-page .tg-list-item {
  margin: 0;
  padding: 0;
  min-width: 0;
}

.tg-page .tg-list-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 11px 13px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  text-align: start;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.tg-page .tg-list-row:hover:not(:disabled) {
  border-color: var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 3%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-list-row-selected,
.tg-page .tg-list-row-selected:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-list-row:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.tg-page .tg-list-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.tg-page .tg-list-title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}

.tg-page .tg-list-head .tg-badge {
  flex: none;
  margin-top: 1px;
}

.tg-page .tg-list-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 10px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-list-workspace {
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}

.tg-page .tg-list-updated {
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.tg-page .tg-list-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
}

.tg-page .tg-list-topics {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
}

.tg-page .tg-list-relations {
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 80%, transparent);
  font-size: 12px;
  line-height: 1.4;
  color: var(--dsw-alias-label-secondary);
}

/* ---------- Graph canvas ---------- */

.tg-page .tg-graph {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 280px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background-color: var(--dsw-alias-bg-layer-1);
  background-image: radial-gradient(
    circle,
    color-mix(in srgb, var(--dsw-alias-label-secondary) 24%, transparent) 1px,
    transparent 1.2px
  );
  background-size: 22px 22px;
  cursor: grab;
  isolation: isolate;
}

.tg-page .tg-graph:active {
  cursor: grabbing;
}

.tg-page .tg-graph-empty-root {
  cursor: default;
}

.tg-page .tg-graph-limited {
  flex: none;
  margin: 0;
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, var(--dsw-alias-border-l1));
  border-radius: 9px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, var(--dsw-alias-bg-layer-1));
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.tg-page .tg-graph-tools {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, transparent);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent);
}

.tg-page .tg-graph-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 28px;
  margin: 0;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 15px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.tg-page .tg-graph-tool:hover {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-graph-tool:active {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent);
}

.tg-page .tg-graph-tool-fit {
  min-width: 0;
  padding: 0 10px;
  font-size: 12px;
}

/* The world layer is transformed and sized inline by GraphCanvas; CSS only
   anchors its origin. Node positions and the world transform must stay inline. */
.tg-page .tg-graph-world {
  position: absolute;
  top: 0;
  left: 0;
  user-select: none;
  -webkit-user-select: none;
}

.tg-page .tg-graph-edges {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  overflow: visible;
}

.tg-page .tg-edge {
  fill: none;
  stroke: var(--dsw-alias-label-secondary);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.8;
  pointer-events: none;
  transition: stroke 120ms ease, opacity 120ms ease, stroke-width 120ms ease;
}

.tg-page .tg-edge-shared {
  stroke: color-mix(in srgb, var(--dsw-alias-label-secondary) 62%, var(--dsw-alias-border-l2));
  stroke-width: 1.5;
  stroke-dasharray: 3 5;
}

.tg-page .tg-edge-explicit {
  stroke: var(--dsw-alias-label-secondary);
  stroke-width: 1.75;
  stroke-dasharray: 7 4;
}

.tg-page .tg-edge-manual {
  stroke: var(--dsw-alias-state-success-primary);
  stroke-width: 2;
  stroke-dasharray: none;
}

.tg-page .tg-edge-topic {
  stroke: color-mix(in srgb, var(--dsw-alias-border-l2) 70%, var(--dsw-alias-label-secondary) 30%);
  stroke-width: 1.25;
  stroke-dasharray: none;
}

.tg-page .tg-edge-active {
  stroke: var(--dsw-alias-brand-primary);
  stroke-width: 2.25;
  opacity: 1;
}

.tg-page .tg-edge-selected {
  stroke: var(--dsw-alias-brand-primary);
  stroke-width: 2.75;
  opacity: 1;
}

.tg-page .tg-edge-dimmed {
  opacity: 0.4;
}

/* The invisible hit path keeps its inline stroke width and pointer events; the
   focus ring is a translucent brand band along the same geometry. */
.tg-page .tg-edge-hit {
  fill: none;
  stroke: transparent;
  pointer-events: stroke;
  cursor: pointer;
  outline: none;
}

.tg-page .tg-edge-hit:focus-visible {
  stroke: var(--dsw-alias-brand-primary);
  stroke-opacity: 0.36;
}

.tg-page .tg-edge-arrow {
  fill: var(--dsw-alias-label-secondary);
}

/* Labels live in their own non-interactive SVG that GraphCanvas renders above
   the node buttons, so cards can never cover an edge caption. */
.tg-page .tg-graph-labels {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 3;
  display: block;
  overflow: visible;
  pointer-events: none;
}

.tg-page .tg-edge-label {
  fill: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  paint-order: stroke;
  stroke: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, transparent);
  stroke-width: 4px;
  stroke-linejoin: round;
  pointer-events: none;
  user-select: none;
}

.tg-page .tg-edge-label-active {
  fill: var(--dsw-alias-brand-primary);
  font-weight: 600;
}

.tg-page .tg-edge-label-selected {
  fill: var(--dsw-alias-brand-primary);
  font-weight: 600;
}

.tg-page .tg-edge-label-dimmed {
  opacity: 0.6;
}

/* Nodes are absolutely positioned via inline left/top/transform. Never set
   those properties here; only presentation is styled. */
.tg-page .tg-node {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  max-width: 140px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 11px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.35;
  text-align: center;
  cursor: grab;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, opacity 120ms ease;
}

.tg-page .tg-node:active {
  cursor: grabbing;
}

.tg-page .tg-node-session {
  min-width: 64px;
}

.tg-page .tg-node-label {
  flex: 0 1 auto;
  min-width: 0;
}

.tg-page .tg-node-session .tg-node-label {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  max-width: 100%;
  overflow: hidden;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.tg-page .tg-node-topic {
  gap: 5px;
  max-width: 136px;
  padding: 5px 10px;
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, var(--dsw-alias-border-l1));
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, var(--dsw-alias-bg-layer-1));
  font-size: 13px;
}

.tg-page .tg-node-topic::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary);
}

.tg-page .tg-node-topic .tg-node-label {
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tg-page .tg-node:hover {
  z-index: 2;
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-2));
}

.tg-page .tg-node-topic:hover {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-node:focus-visible {
  /* Above the label overlay (z-index 3) so the focus ring is never covered;
     graph tools stay on top at z-index 5. */
  z-index: 4;
  outline: 3px solid var(--dsw-alias-brand-primary);
  outline-offset: 3px;
}

.tg-page .tg-node.tg-node-selected {
  z-index: 2;
  border-color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-2));
  box-shadow:
    0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent),
    0 4px 12px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);
}

.tg-page .tg-node-topic.tg-node-selected {
  border-color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-node.tg-node-neighbor {
  z-index: 1;
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-2));
}

.tg-page .tg-node-topic.tg-node-neighbor {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-node.tg-node-dimmed {
  opacity: 0.65;
}

.tg-page .tg-node.tg-node-dimmed:hover,
.tg-page .tg-node.tg-node-dimmed:focus-visible {
  opacity: 0.9;
}

.tg-page .tg-graph-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  color: var(--dsw-alias-label-secondary);
  text-align: center;
}

.tg-page .tg-graph-empty .tg-empty-state {
  padding: 18px 22px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 82%, transparent);
}

/* ---------- Inspector ---------- */

.tg-page .tg-inspector {
  flex: 0 0 340px;
  width: 340px;
  max-width: 340px;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 14px 18px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent) transparent;
}

.tg-page .tg-inspector > * {
  min-width: 0;
}

.tg-page .tg-details {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.tg-page .tg-inspector-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}

.tg-page .tg-inspector-kind {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-inspector-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}

.tg-page .tg-topic-description {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tg-page .tg-topic-aliases {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.tg-page .tg-topic-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 12px;
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}

.tg-page .tg-inspector-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  margin-top: 4px;
}

.tg-page .tg-inspector-actions-secondary {
  margin-top: 0;
}

.tg-page .tg-inspector-actions-secondary .tg-button {
  flex: 1 1 auto;
}

.tg-page .tg-meta {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 4px 10px;
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.5;
}

.tg-page .tg-meta dt {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-weight: 400;
}

.tg-page .tg-meta dd {
  margin: 0;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}

.tg-page .tg-usage-detail {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}

.tg-page .tg-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.tg-page .tg-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  min-width: 0;
}

.tg-page .tg-section-title {
  margin: 0;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-subsection-title {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--dsw-alias-label-primary);
}

.tg-page .tg-related-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  min-width: 0;
}

.tg-page .tg-related-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 90%, transparent);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
  font-size: 12px;
  line-height: 1.5;
}

.tg-page .tg-related-ignored {
  opacity: 0.72;
  border-style: dashed;
}

.tg-page .tg-related-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 5px 8px;
  min-width: 0;
}

.tg-page .tg-related-title {
  flex: 1 1 120px;
  min-width: 0;
  font-size: 12.5px;
}

.tg-page .tg-link-button {
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-weight: 500;
  line-height: inherit;
  text-align: start;
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent);
  text-underline-offset: 2px;
  cursor: pointer;
  overflow-wrap: anywhere;
  appearance: none;
  -webkit-appearance: none;
  transition: text-decoration-color 120ms ease, color 120ms ease;
}

.tg-page .tg-link-button:hover {
  text-decoration-color: var(--dsw-alias-brand-primary);
}

.tg-page .tg-link-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tg-page .tg-related-detail {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tg-page .tg-related-direction {
  margin: 0;
  padding: 4px 7px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.tg-page .tg-related-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

.tg-page .tg-ignored {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--dsw-alias-border-l1);
}

.tg-page .tg-link-form,
.tg-page .tg-topic-form {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
  margin: 0;
  padding: 10px 12px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 2%, var(--dsw-alias-bg-base));
}

.tg-page .tg-form-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.tg-page .tg-warning {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, var(--dsw-alias-border-l1));
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1));
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* Q&A cards and original text */

.tg-page .tg-qa-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  min-width: 0;
}

.tg-page .tg-qa-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  margin: 0;
  padding: 10px 11px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 11px;
  background: var(--dsw-alias-bg-layer-2);
  font-size: 12.5px;
  line-height: 1.5;
}

.tg-page .tg-qa-card-compact {
  gap: 5px;
  padding: 8px 10px;
}

.tg-page .tg-qa-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  min-width: 0;
}

.tg-page .tg-qa-session {
  flex: 1 1 120px;
  min-width: 0;
  font-size: 12.5px;
}

.tg-page .tg-qa-summary {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tg-page .tg-qa-badges {
  margin: 0;
}

.tg-page .tg-qa-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 1px;
}

.tg-page .tg-original {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  margin-top: 2px;
  padding: 9px 10px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 9px;
  background: var(--dsw-alias-bg-base);
}

.tg-page .tg-original-label {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-pre {
  max-width: 100%;
  max-height: 360px;
  margin: 0;
  padding: 8px 10px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 85%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 3%, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  tab-size: 2;
}

.tg-page .tg-original-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent);
}

.tg-page .tg-original-error-text {
  margin: 0;
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 70%, var(--dsw-alias-label-primary));
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* Skipped turns */

.tg-page .tg-skip-list {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 5px 6px;
  margin: 0;
  padding: 0;
  min-width: 0;
}

.tg-page .tg-skip-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 60%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 10%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.45;
}

.tg-page .tg-skip-turn {
  flex: none;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  font-variant-numeric: tabular-nums;
}

.tg-page .tg-skip-reason {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* Edge details */

.tg-page .tg-edge-endpoints {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.45;
}

.tg-page .tg-edge-endpoints .tg-link-button {
  flex: 1 1 100px;
  min-width: 0;
}

/* The arrow between endpoints shares the tg-edge-arrow hook with the SVG
   marker path; here it tints text instead of a fill. */
.tg-page .tg-edge-endpoints .tg-edge-arrow {
  flex: none;
  color: var(--dsw-alias-label-secondary);
  fill: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1;
}

.tg-page .tg-evidence {
  margin: 0;
  padding: 6px 8px;
  border: 1px dashed var(--dsw-alias-border-l1);
  border-radius: 7px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 3%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

/* ---------- Batch update dialog ---------- */

.tg-page .tg-overlay {
  position: absolute;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  /* The host mask token (used by DSH's own modals) reads as a scrim in both
     themes; bg-overlay is a raised-surface color and is nearly invisible in
     the light theme. */
  background: var(--dsw-alias-bg-mask-1);
}

.tg-page .tg-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 560px;
  max-height: 80vh;
  margin: auto;
  padding: 18px 20px;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  box-shadow:
    0 16px 40px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent),
    0 2px 6px color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent);
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent) transparent;
}

.tg-page .tg-dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.tg-page .tg-dialog-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}

.tg-page .tg-dialog .tg-dialog-close {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
}

.tg-page .tg-dialog-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}

.tg-page .tg-batch-empty {
  margin: 0;
  padding: 14px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 10px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  text-align: center;
}

.tg-page .tg-batch-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-width: 0;
}

.tg-page .tg-batch-count {
  margin-inline-start: auto;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tg-page .tg-batch-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 220px;
  margin: 0;
  padding: 3px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-base);
  min-width: 0;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent) transparent;
}

.tg-page .tg-batch-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 5px 10px;
  min-width: 0;
  margin: 0;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.tg-page .tg-batch-row:hover {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, transparent);
}

.tg-page .tg-batch-row-selected,
.tg-page .tg-batch-row-selected:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, transparent);
}

.tg-page .tg-batch-label {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 1 1 200px;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}

.tg-page .tg-batch-label input[type='checkbox'] {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 2px 0 0;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}

.tg-page .tg-batch-label input[type='checkbox']:disabled {
  cursor: not-allowed;
}

.tg-page .tg-batch-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tg-page .tg-batch-meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 6px;
  flex: 0 1 auto;
  max-width: 100%;
  min-width: 0;
}

.tg-page .tg-batch-workspace {
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  overflow-wrap: anywhere;
  text-align: end;
}

.tg-page .tg-mode {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 10px 12px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 11px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 2%, var(--dsw-alias-bg-base));
}

.tg-page .tg-mode:disabled {
  opacity: 0.6;
}

.tg-page .tg-mode-legend {
  padding: 0 4px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary);
}

.tg-page .tg-mode .tg-radio {
  flex: 1 1 180px;
  align-items: flex-start;
  gap: 8px;
  min-height: 44px;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2);
  font-size: 12.5px;
  line-height: 1.4;
  white-space: normal;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.tg-page .tg-mode .tg-radio input {
  margin-top: 2px;
}

.tg-page .tg-mode .tg-radio:hover {
  border-color: var(--dsw-alias-border-l2);
}

.tg-page .tg-mode .tg-radio:has(input:checked) {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1));
}

.tg-page .tg-mode .tg-radio:has(input:disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}

.tg-page .tg-mode .tg-radio span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.tg-page .tg-mode-hint {
  flex-basis: 100%;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.tg-page .tg-batch-model {
  margin: 0;
  padding: 6px 9px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 3%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.tg-page .tg-dialog-error {
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 70%, var(--dsw-alias-label-primary));
  font-size: 12.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.tg-page .tg-dialog-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 80%, transparent);
}

/* ---------- Focus visibility (keyboard) ---------- */

.tg-page .tg-button:focus-visible,
.tg-page .tg-tab:focus-visible,
.tg-page .tg-link-button:focus-visible,
.tg-page .tg-chip-button:focus-visible,
.tg-page .tg-list-row:focus-visible,
.tg-page .tg-graph-tool:focus-visible,
.tg-page .tg-menu-item:focus-visible,
.tg-page .tg-notice-close:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}

.tg-page .tg-check input:focus-visible,
.tg-page .tg-radio input:focus-visible,
.tg-page .tg-batch-label input:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}

/* ---------- Unobtrusive scrollbars ---------- */

.tg-page .tg-inspector::-webkit-scrollbar,
.tg-page .tg-list::-webkit-scrollbar,
.tg-page .tg-dialog::-webkit-scrollbar,
.tg-page .tg-batch-list::-webkit-scrollbar,
.tg-page .tg-job-error-list::-webkit-scrollbar,
.tg-page .tg-pre::-webkit-scrollbar,
.tg-page .tg-textarea::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.tg-page .tg-inspector::-webkit-scrollbar-thumb,
.tg-page .tg-list::-webkit-scrollbar-thumb,
.tg-page .tg-dialog::-webkit-scrollbar-thumb,
.tg-page .tg-batch-list::-webkit-scrollbar-thumb,
.tg-page .tg-job-error-list::-webkit-scrollbar-thumb,
.tg-page .tg-pre::-webkit-scrollbar-thumb,
.tg-page .tg-textarea::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
}

.tg-page .tg-inspector::-webkit-scrollbar-thumb:hover,
.tg-page .tg-list::-webkit-scrollbar-thumb:hover,
.tg-page .tg-dialog::-webkit-scrollbar-thumb:hover,
.tg-page .tg-batch-list::-webkit-scrollbar-thumb:hover,
.tg-page .tg-job-error-list::-webkit-scrollbar-thumb:hover,
.tg-page .tg-pre::-webkit-scrollbar-thumb:hover,
.tg-page .tg-textarea::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent);
}

.tg-page .tg-inspector::-webkit-scrollbar-track,
.tg-page .tg-list::-webkit-scrollbar-track,
.tg-page .tg-dialog::-webkit-scrollbar-track,
.tg-page .tg-batch-list::-webkit-scrollbar-track,
.tg-page .tg-job-error-list::-webkit-scrollbar-track,
.tg-page .tg-pre::-webkit-scrollbar-track,
.tg-page .tg-textarea::-webkit-scrollbar-track {
  background: transparent;
}

/* ---------- Responsive: tablet and stacked layout ---------- */

@media (max-width: 1100px) {
  .tg-page {
    overflow-x: hidden;
    overflow-y: auto;
  }

  .tg-page .tg-body {
    flex: 0 0 auto;
    flex-direction: column;
    gap: 12px;
  }

  .tg-page .tg-main {
    flex: 0 0 auto;
    width: 100%;
    min-height: 0;
  }

  .tg-page .tg-graph {
    flex: 0 0 auto;
    height: 56vh;
    min-height: 420px;
    max-height: 620px;
  }

  .tg-page .tg-list {
    flex: 0 1 auto;
    max-height: 60vh;
  }

  .tg-page .tg-empty {
    flex: 0 0 auto;
    min-height: 240px;
  }

  .tg-page .tg-inspector {
    flex: 0 0 auto;
    width: 100%;
    max-width: none;
    max-height: none;
    overflow: visible;
  }

  .tg-page .tg-overlay {
    position: fixed;
  }
}

/* ---------- Responsive: medium widths ---------- */

@media (max-width: 820px) {
  .tg-page .tg-toolbar-actions {
    margin-inline-start: 0;
  }

  .tg-page .tg-search {
    max-width: none;
  }

  .tg-page .tg-filter-field {
    flex: 1 1 140px;
  }
}

/* ---------- Responsive: narrow phones ---------- */

@media (max-width: 640px) {
  .tg-page {
    gap: 8px;
    padding: 12px 12px 16px;
  }

  .tg-page .tg-toolbar {
    gap: 8px;
  }

  .tg-page .tg-toolbar-row {
    gap: 6px 8px;
  }

  .tg-page .tg-title {
    font-size: 17px;
  }

  .tg-page .tg-toolbar-actions {
    width: 100%;
    margin-inline-start: 0;
  }

  .tg-page .tg-toolbar-actions > .tg-button,
  .tg-page .tg-toolbar-actions > .tg-more {
    flex: 1 1 auto;
  }

  .tg-page .tg-toolbar-actions > .tg-more > .tg-button {
    width: 100%;
  }

  .tg-page .tg-loading-inline {
    flex: 1 1 100%;
  }

  .tg-page .tg-search {
    flex: 1 1 100%;
    max-width: none;
  }

  .tg-page .tg-filter-field {
    flex: 1 1 calc(50% - 8px);
    min-width: 0;
  }

  .tg-page .tg-edge-filters {
    flex: 1 1 100%;
  }

  .tg-page .tg-graph {
    height: 52vh;
    min-height: 420px;
    max-height: 520px;
    border-radius: 12px;
  }

  .tg-page .tg-graph-tools {
    top: 8px;
    right: 8px;
  }

  .tg-page .tg-inspector {
    padding: 12px 12px 16px;
    border-radius: 12px;
  }

  .tg-page .tg-overlay {
    padding: 12px;
  }

  .tg-page .tg-dialog {
    gap: 10px;
    max-height: calc(100vh - 24px);
    max-height: calc(100dvh - 24px);
    padding: 14px;
    border-radius: 14px;
  }

  .tg-page .tg-batch-list {
    max-height: 30vh;
  }

  .tg-page .tg-batch-count {
    flex-basis: 100%;
    margin-inline-start: 0;
  }

  .tg-page .tg-dialog-actions .tg-button {
    flex: 1 1 auto;
  }
}

@media (max-width: 420px) {
  .tg-page {
    padding: 10px 10px 14px;
  }

  .tg-page .tg-edge-filters {
    padding: 4px 8px 6px;
  }

  .tg-page .tg-dialog {
    gap: 9px;
    padding: 12px;
  }

  .tg-page .tg-dialog-actions {
    padding-top: 8px;
  }

  .tg-page .tg-batch-row {
    padding: 6px;
  }
}

/* ---------- Responsive: short desktop viewports ---------- */

/* With a wide-but-short panel the toolbar, banners, and job panel can leave
   less than a usable canvas height. The page becomes the scroll container and
   the body keeps a floor (graph 280px + limited banner + gap) so the graph is
   never clipped. The body still grows with flex-grow when there is room, so
   short desktops without extra banners look the same as taller ones. The
   overlay switches to the viewport so it stays put while the page is scrolled. */
@media (min-width: 1101px) and (max-height: 800px) {
  .tg-page {
    overflow-x: hidden;
    overflow-y: auto;
  }

  .tg-page .tg-body {
    flex: 1 1 0;
    min-height: 330px;
  }

  .tg-page .tg-overlay {
    position: fixed;
  }
}

/* ---------- Touch / coarse pointers ---------- */

@media (pointer: coarse) {
  .tg-page .tg-button {
    height: 36px;
    padding: 0 14px;
    font-size: 13px;
  }

  .tg-page .tg-button-small {
    height: 32px;
    padding: 0 12px;
    font-size: 12.5px;
  }

  /* Restore the generic touch target on the dialog's close button: the
     desktop accent rule (.tg-dialog .tg-dialog-close) is more specific. */
  .tg-page .tg-dialog .tg-dialog-close {
    height: 36px;
    padding: 0 14px;
    font-size: 13px;
  }

  .tg-page .tg-tab,
  .tg-page .tg-view-tabs .tg-list-toggle {
    height: 34px;
    padding: 0 12px;
  }

  .tg-page .tg-graph-tool {
    min-width: 36px;
    height: 36px;
    padding: 0 9px;
  }

  .tg-page .tg-graph-tool-fit {
    padding: 0 12px;
    font-size: 12.5px;
  }

  .tg-page .tg-search {
    height: 40px;
    padding: 0 12px;
    font-size: 16px;
  }

  .tg-page .tg-select {
    height: 40px;
    padding: 0 10px;
    font-size: 16px;
  }

  .tg-page .tg-input {
    height: 40px;
    padding: 0 12px;
    font-size: 16px;
  }

  .tg-page .tg-textarea {
    min-height: 96px;
    padding: 9px 12px;
    font-size: 16px;
  }

  .tg-page .tg-check,
  .tg-page .tg-radio {
    min-height: 36px;
    font-size: 13px;
  }

  .tg-page .tg-check input,
  .tg-page .tg-radio input {
    width: 18px;
    height: 18px;
  }

  .tg-page .tg-chip-button {
    min-height: 32px;
    padding-inline: 12px;
  }

  .tg-page .tg-link-button {
    padding-block: 4px;
  }

  .tg-page .tg-menu-item {
    min-height: 40px;
  }

  .tg-page .tg-notice-close {
    width: 34px;
    height: 34px;
  }

  .tg-page .tg-batch-label input[type='checkbox'] {
    width: 18px;
    height: 18px;
  }
}

/* ---------- Reduced motion ---------- */

@media (prefers-reduced-motion: reduce) {
  .tg-page *,
  .tg-page *::before,
  .tg-page *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}
`
