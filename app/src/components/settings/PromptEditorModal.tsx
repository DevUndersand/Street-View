import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  PROMPT_ENTRIES,
  buildPromptsExportObject,
  extractPromptPlaceholders,
  getEffectivePromptsMap,
  loadPromptOverrides,
  normalizePromptOverrides,
  parsePromptOverridesJson,
  savePromptOverrides,
  type PromptEntry,
  type PromptOverrides,
} from '@/ai/prompts';
import { Modal } from '@/components/ui/Modal';
import styles from './PromptEditorModal.module.css';

interface PromptEditorModalProps {
  onClose: () => void;
}

interface SectionGroup {
  section: string;
  entries: PromptEntry[];
}

interface CategoryGroup {
  category: string;
  count: number;
  sections: SectionGroup[];
}

function groupByCategory(entries: readonly PromptEntry[]): CategoryGroup[] {
  const catMap = new Map<string, Map<string, PromptEntry[]>>();
  for (const entry of entries) {
    let secMap = catMap.get(entry.category);
    if (!secMap) {
      secMap = new Map<string, PromptEntry[]>();
      catMap.set(entry.category, secMap);
    }
    const list = secMap.get(entry.section);
    if (list) list.push(entry);
    else secMap.set(entry.section, [entry]);
  }
  return Array.from(catMap, ([category, secMap]) => {
    const sections = Array.from(secMap, ([section, items]) => ({ section, entries: items }));
    const count = sections.reduce((sum, sec) => sum + sec.entries.length, 0);
    return { category, count, sections };
  });
}

function draftToOverrides(draft: Record<string, string>): PromptOverrides {
  return normalizePromptOverrides(draft);
}

/**
 * In-game JSON prompt editor modal opened from Settings → Role-play.
 * Every prompt from `config/prompts.json` is editable, organized into
 * collapsible categories, searchable, exportable / importable as JSON, and
 * individually restorable back to its default from `config/prompts.default.json`.
 */
export function PromptEditorModal({ onClose }: PromptEditorModalProps) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    getEffectivePromptsMap(loadPromptOverrides()),
  );
  const [savedOverrides, setSavedOverrides] = useState<PromptOverrides>(() => loadPromptOverrides());
  const [selectedPath, setSelectedPath] = useState<string>(
    () => PROMPT_ENTRIES[0]?.path ?? '',
  );
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>(() => {
    const first = PROMPT_ENTRIES[0]?.category;
    return first ? { [first]: true } : {};
  });
  const [query, setQuery] = useState('');
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentOverrides = useMemo(() => draftToOverrides(draft), [draft]);
  const modifiedCount = Object.keys(currentOverrides).length;
  const isDirty = useMemo(() => {
    const keysA = Object.keys(currentOverrides);
    const keysB = Object.keys(savedOverrides);
    if (keysA.length !== keysB.length) return true;
    return keysA.some((key) => currentOverrides[key] !== savedOverrides[key]);
  }, [currentOverrides, savedOverrides]);

  const filteredEntries = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return PROMPT_ENTRIES.filter((entry) => {
      if (modifiedOnly && currentOverrides[entry.path] === undefined) return false;
      if (!needle) return true;
      return (
        entry.path.toLowerCase().includes(needle) ||
        entry.category.toLowerCase().includes(needle) ||
        entry.section.toLowerCase().includes(needle) ||
        entry.label.toLowerCase().includes(needle)
      );
    });
  }, [query, modifiedOnly, currentOverrides]);

  const grouped = useMemo(() => groupByCategory(filteredEntries), [filteredEntries]);
  const forceExpandAll = query.trim().length > 0 || modifiedOnly;

  const selectedEntry = useMemo(
    () => PROMPT_ENTRIES.find((entry) => entry.path === selectedPath) ?? PROMPT_ENTRIES[0] ?? null,
    [selectedPath],
  );

  const selectedValue = selectedEntry ? (draft[selectedEntry.path] ?? selectedEntry.defaultValue) : '';
  const selectedIsModified = selectedEntry
    ? currentOverrides[selectedEntry.path] !== undefined
    : false;
  const placeholders = useMemo(
    () => (selectedEntry ? extractPromptPlaceholders(selectedEntry.defaultValue) : []),
    [selectedEntry],
  );

  const toggleCategory = (category: string): void => {
    setExpandedCategories((prev) => ({ ...prev, [category]: !prev[category] }));
  };

  const setAllCategoriesExpanded = (expanded: boolean): void => {
    const next: Record<string, boolean> = {};
    for (const group of grouped) next[group.category] = expanded;
    setExpandedCategories(next);
  };

  const handleSave = (): void => {
    const persisted = savePromptOverrides(currentOverrides);
    setSavedOverrides(persisted);
    setErrorMessage(null);
    setStatusMessage(
      Object.keys(persisted).length === 0
        ? 'All prompts are at built-in defaults.'
        : `Saved ${Object.keys(persisted).length} customized prompt${Object.keys(persisted).length === 1 ? '' : 's'} as JSON.`,
    );
  };

  const handleRestoreSelected = (): void => {
    if (!selectedEntry) return;
    setDraft((prev) => ({ ...prev, [selectedEntry.path]: selectedEntry.defaultValue }));
    setErrorMessage(null);
    setStatusMessage(`Restored "${selectedEntry.path}" to default (click Save to apply).`);
  };

  const handleRestoreAll = (): void => {
    const next: Record<string, string> = {};
    for (const entry of PROMPT_ENTRIES) next[entry.path] = entry.defaultValue;
    setDraft(next);
    setErrorMessage(null);
    setStatusMessage('All prompts reset to defaults (click Save to apply).');
  };

  const handleExport = (): void => {
    try {
      const payload = buildPromptsExportObject(currentOverrides);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'prompts.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setErrorMessage(null);
      setStatusMessage('Exported prompts.json.');
    } catch {
      setErrorMessage('Could not export prompts JSON.');
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parsePromptOverridesJson(text);
      setDraft(getEffectivePromptsMap(imported));
      setErrorMessage(null);
      const count = Object.keys(imported).length;
      setStatusMessage(
        count === 0
          ? 'Imported JSON matches all built-in defaults (click Save to apply).'
          : `Imported ${count} prompt override${count === 1 ? '' : 's'} (click Save to apply).`,
      );
    } catch (caught) {
      setStatusMessage(null);
      setErrorMessage(caught instanceof Error ? caught.message : 'Invalid prompts JSON file.');
    }
  };

  return (
    <Modal
      labelledBy="prompt-editor-title"
      onClose={onClose}
      wide
      fixedHeight
      className={styles.modalDialog}
      bodyClassName={styles.modalBody}
      header={
        <header className={styles.header}>
          <div className={styles.heading}>
            <span className={styles.kicker} aria-hidden="true">
              SYSTEM // PROMPTS.JSON
            </span>
            <h2 id="prompt-editor-title" className={styles.title}>
              Prompt Editor
            </h2>
          </div>
          <div className={styles.headerActions}>
            <span className={styles.countBadge}>
              {modifiedCount} / {PROMPT_ENTRIES.length} modified
            </span>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close prompt editor"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>
      }
      footer={
        <footer className={styles.footer}>
          <div className={styles.footerLeft}>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className={styles.hiddenInput}
              onChange={(event) => void handleImportFile(event)}
            />
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => fileInputRef.current?.click()}
            >
              Import JSON
            </button>
            <button type="button" className={styles.secondaryBtn} onClick={handleExport}>
              Export JSON
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={modifiedCount === 0}
              onClick={handleRestoreAll}
            >
              Restore all defaults
            </button>
          </div>
          <div className={styles.footerRight}>
            <button type="button" className={styles.secondaryBtn} onClick={onClose}>
              {isDirty ? 'Cancel' : 'Close'}
            </button>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={!isDirty}
              onClick={handleSave}
            >
              Save prompts
            </button>
          </div>
        </footer>
      }
    >
      <div className={styles.layout}>
        <aside className={styles.sidebar} aria-label="Prompt list">
          <div className={styles.filters}>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Filter prompts…"
              aria-label="Filter prompts"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className={styles.filterRow}>
              <label className={styles.filterToggle}>
                <input
                  type="checkbox"
                  checked={modifiedOnly}
                  onChange={(event) => setModifiedOnly(event.target.checked)}
                />
                <span>Modified only</span>
              </label>
              <div className={styles.treeActions}>
                <button
                  type="button"
                  className={styles.textBtn}
                  onClick={() => setAllCategoriesExpanded(true)}
                >
                  Expand
                </button>
                <span className={styles.treeSep} aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  className={styles.textBtn}
                  onClick={() => setAllCategoriesExpanded(false)}
                >
                  Collapse
                </button>
              </div>
            </div>
          </div>

          <div className={styles.listScroll}>
            {grouped.length === 0 ? (
              <p className={styles.emptyList}>No matching prompts.</p>
            ) : (
              grouped.map((cat) => {
                const isOpen = forceExpandAll || Boolean(expandedCategories[cat.category]);
                const catModified = cat.sections.reduce(
                  (sum, sec) =>
                    sum + sec.entries.filter((e) => currentOverrides[e.path] !== undefined).length,
                  0,
                );
                return (
                  <div key={cat.category} className={styles.category}>
                    <button
                      type="button"
                      className={styles.categoryToggle}
                      aria-expanded={isOpen}
                      onClick={() => toggleCategory(cat.category)}
                    >
                      <span className={styles.categoryLeft}>
                        <span className={styles.chevron} aria-hidden="true">
                          {isOpen ? '▾' : '▸'}
                        </span>
                        <span className={styles.categoryName}>{cat.category}</span>
                      </span>
                      <span className={styles.categoryMeta}>
                        {catModified > 0 && (
                          <span className={styles.catModifiedBadge} title="Modified prompts">
                            {catModified}
                          </span>
                        )}
                        <span className={styles.categoryCount}>{cat.count}</span>
                      </span>
                    </button>

                    {isOpen && (
                      <div className={styles.categoryBody}>
                        {cat.sections.map((sec) => (
                          <div key={`${cat.category}:${sec.section}`} className={styles.section}>
                            {cat.sections.length > 1 && (
                              <div className={styles.sectionTitle}>{sec.section}</div>
                            )}
                            {sec.entries.map((entry) => {
                              const active = selectedEntry?.path === entry.path;
                              const modified = currentOverrides[entry.path] !== undefined;
                              return (
                                <button
                                  key={entry.path}
                                  type="button"
                                  className={`${styles.item} ${active ? styles.itemActive : ''}`}
                                  onClick={() => {
                                    setSelectedPath(entry.path);
                                    setStatusMessage(null);
                                    setErrorMessage(null);
                                  }}
                                >
                                  <span className={styles.itemLabel}>{entry.label}</span>
                                  {modified && (
                                    <span
                                      className={styles.modifiedDot}
                                      title="Modified from default"
                                      aria-label="Modified"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <section className={styles.editorPane} aria-label="Selected prompt editor">
          {selectedEntry ? (
            <>
              <div className={styles.editorHead}>
                <div className={styles.editorMeta}>
                  <div className={styles.editorTitleRow}>
                    <span className={styles.editorSection}>{selectedEntry.category}</span>
                    <span className={styles.editorSlash}>/</span>
                    <span className={styles.editorSection}>{selectedEntry.section}</span>
                    <span className={styles.editorSlash}>/</span>
                    <strong className={styles.editorLabel}>{selectedEntry.label}</strong>
                    {selectedIsModified && <span className={styles.modifiedTag}>Modified</span>}
                  </div>
                  <code className={styles.editorPath}>{selectedEntry.path}</code>
                </div>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={!selectedIsModified}
                  onClick={handleRestoreSelected}
                >
                  Restore default
                </button>
              </div>

              {placeholders.length > 0 && (
                <div className={styles.placeholderBar}>
                  <span className={styles.placeholderTitle}>Template variables:</span>
                  {placeholders.map((name) => {
                    const missing = !selectedValue.includes(`<<${name}>>`);
                    return (
                      <code
                        key={name}
                        className={`${styles.placeholderChip} ${
                          missing ? styles.placeholderMissing : ''
                        }`}
                        title={
                          missing
                            ? `<<${name}>> is in the default prompt but missing from your edit.`
                            : `Injected at runtime.`
                        }
                      >
                        {`<<${name}>>`}
                      </code>
                    );
                  })}
                </div>
              )}

              <textarea
                className={styles.textarea}
                aria-label={`Prompt template for ${selectedEntry.path}`}
                value={selectedValue}
                spellCheck={false}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setDraft((prev) => ({ ...prev, [selectedEntry.path]: nextValue }));
                  setStatusMessage(null);
                  setErrorMessage(null);
                }}
              />

              <div className={styles.editorFoot}>
                <span className={styles.charCount}>
                  {selectedValue.length} chars (default: {selectedEntry.defaultValue.length})
                </span>
                {errorMessage && (
                  <span className={styles.errorText} role="alert">
                    {errorMessage}
                  </span>
                )}
                {!errorMessage && statusMessage && (
                  <span className={styles.statusText} role="status">
                    {statusMessage}
                  </span>
                )}
              </div>
            </>
          ) : (
            <p className={styles.emptyList}>Select a prompt to edit.</p>
          )}
        </section>
      </div>
    </Modal>
  );
}
