import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiClient } from '../../../utils/apiClient';
import {
  MEMORY_CATEGORY_LABELS,
  SOURCE_PLATFORM_LABELS,
  type MemoryCategory,
  type MemoryItem,
  type SourcePlatform,
} from '../../../utils/apiTypes';
import { formatPercent, formatRelativeTime } from '../utils/formatters';
import { MemoryDetailModal } from './MemoryDetailModal';

interface MemoriesTabProps {
  onMemoriesMutated: () => Promise<void>;
}

const PAGE_SIZE = 20;
const CATEGORY_OPTIONS = Object.entries(MEMORY_CATEGORY_LABELS) as Array<
  [MemoryCategory, string]
>;
const PLATFORM_OPTIONS = Object.entries(SOURCE_PLATFORM_LABELS) as Array<
  [SourcePlatform, string]
>;

export function MemoriesTab({ onMemoriesMutated }: MemoriesTabProps) {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Search & filters
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | ''>('');
  const [platformFilter, setPlatformFilter] = useState<SourcePlatform | ''>('');

  // Manual add form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('general');
  const [isCreating, setIsCreating] = useState(false);

  // Bulk selection & detail modal
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [deletingSingleId, setDeletingSingleId] = useState<string | null>(null);
  const [inspectedMemory, setInspectedMemory] = useState<MemoryItem | null>(null);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchMemories = useCallback(
    async (options: { append?: boolean; offset?: number } = {}) => {
      const append = options.append ?? false;
      const offset = options.offset ?? 0;

      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const result = await apiClient.listMemories({
          limit: PAGE_SIZE,
          offset,
          q: debouncedQuery || undefined,
          category: categoryFilter || undefined,
          source_platform: platformFilter || undefined,
        });

        setTotal(result.total);
        if (append) {
          setMemories((prev) => {
            const existing = new Set(prev.map((item) => item.id));
            const uniqueNew = result.memories.filter((item) => !existing.has(item.id));
            return [...prev, ...uniqueNew];
          });
        } else {
          setMemories(result.memories);
          setSelectedIds(new Set());
          setConfirmBulkDelete(false);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load memories.');
        if (!append) {
          setMemories([]);
          setTotal(0);
        }
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [debouncedQuery, categoryFilter, platformFilter],
  );

  useEffect(() => {
    void fetchMemories({ append: false, offset: 0 });
  }, [fetchMemories]);

  const flashNotice = (message: string): void => {
    setNotice(message);
    setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3000);
  };

  const handleCreateMemory = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = newContent.trim();
    if (!trimmed) {
      setError('Enter a memory fact before saving.');
      return;
    }

    setIsCreating(true);
    setError(null);
    try {
      await apiClient.createMemory({
        content: trimmed,
        category: newCategory,
        source_platform: 'manual',
      });
      setNewContent('');
      setNewCategory('general');
      setShowAddForm(false);
      flashNotice('Memory saved.');
      await Promise.all([fetchMemories({ append: false, offset: 0 }), onMemoriesMutated()]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create memory.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteSingle = async (memoryId: string): Promise<void> => {
    setDeletingSingleId(memoryId);
    setError(null);
    try {
      await apiClient.deleteMemory(memoryId);
      setMemories((prev) => prev.filter((item) => item.id !== memoryId));
      setTotal((prev) => Math.max(0, prev - 1));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(memoryId);
        return next;
      });
      flashNotice('Memory deleted.');
      await onMemoriesMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
    } finally {
      setDeletingSingleId(null);
    }
  };

  const handleBulkDelete = async (): Promise<void> => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      return;
    }

    setIsBulkDeleting(true);
    setError(null);
    try {
      const response = await apiClient.bulkDeleteMemories(ids);
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      flashNotice(
        `Deleted ${response.deleted_count} ${response.deleted_count === 1 ? 'memory' : 'memories'}.`,
      );
      await Promise.all([fetchMemories({ append: false, offset: 0 }), onMemoriesMutated()]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Bulk delete failed.');
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleUpdateMemory = async (
    memoryId: string,
    updates: { content: string; category: MemoryCategory },
  ): Promise<void> => {
    const updated = await apiClient.updateMemory(memoryId, updates);
    setMemories((prev) => prev.map((item) => (item.id === memoryId ? updated : item)));
    setInspectedMemory(updated);
    flashNotice('Memory updated.');
    await onMemoriesMutated();
  };

  const toggleSelectOne = (memoryId: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(memoryId)) {
        next.delete(memoryId);
      } else {
        next.add(memoryId);
      }
      return next;
    });
    setConfirmBulkDelete(false);
  };

  const allVisibleSelected =
    memories.length > 0 && memories.every((item) => selectedIds.has(item.id));

  const toggleSelectVisible = (): void => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(memories.map((item) => item.id)));
    }
    setConfirmBulkDelete(false);
  };

  const hasActiveFilters = Boolean(debouncedQuery || categoryFilter || platformFilter);
  const hasMore = memories.length < total;

  return (
    <div className="ace-stack">
      <section className="ace-card">
        <div className="ace-toolbar-top">
          <div className="ace-search-wrap">
            <input
              type="search"
              className="ace-input"
              placeholder="Search memories..."
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              aria-label="Search stored memories"
            />
          </div>
          <button
            type="button"
            className="ace-btn ace-btn-primary ace-btn-sm"
            onClick={() => setShowAddForm((prev) => !prev)}
          >
            {showAddForm ? 'Close Form' : '+ Add'}
          </button>
          <button
            type="button"
            className="ace-btn ace-btn-sm ace-btn-ghost"
            onClick={() => void fetchMemories({ append: false, offset: 0 })}
            disabled={isLoading}
          >
            Refresh
          </button>
        </div>

        <div className="ace-filter-row">
          <select
            className="ace-select ace-select-sm"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value as MemoryCategory | '')}
            aria-label="Filter by category"
          >
            <option value="">All Categories</option>
            {CATEGORY_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>

          <select
            className="ace-select ace-select-sm"
            value={platformFilter}
            onChange={(event) => setPlatformFilter(event.target.value as SourcePlatform | '')}
            aria-label="Filter by platform"
          >
            <option value="">All Platforms</option>
            {PLATFORM_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              className="ace-btn ace-btn-sm ace-btn-ghost"
              onClick={() => {
                setSearchInput('');
                setDebouncedQuery('');
                setCategoryFilter('');
                setPlatformFilter('');
              }}
            >
              Reset
            </button>
          )}
        </div>

        {showAddForm && (
          <form className="ace-add-form" onSubmit={(event) => void handleCreateMemory(event)}>
            <label className="ace-field">
              <span className="ace-field-label">New Memory Fact</span>
              <textarea
                className="ace-textarea"
                rows={2}
                placeholder="e.g., Prefer standard CSS over Tailwind in Vite React projects."
                value={newContent}
                onChange={(event) => setNewContent(event.target.value)}
                disabled={isCreating}
              />
            </label>
            <div className="ace-add-form-actions">
              <select
                className="ace-select ace-select-sm"
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value as MemoryCategory)}
                disabled={isCreating}
                aria-label="New memory category"
              >
                {CATEGORY_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="ace-btn ace-btn-primary ace-btn-sm"
                disabled={isCreating || !newContent.trim()}
              >
                {isCreating ? 'Saving...' : 'Save Memory'}
              </button>
            </div>
          </form>
        )}
      </section>

      {notice && (
        <div className="ace-banner ace-banner-success" role="status">
          <div className="ace-banner-body">{notice}</div>
        </div>
      )}

      {error && (
        <div className="ace-banner ace-banner-error" role="alert">
          <div className="ace-banner-body">{error}</div>
          <button
            type="button"
            className="ace-btn ace-btn-sm"
            onClick={() => void fetchMemories({ append: false, offset: 0 })}
          >
            Retry
          </button>
        </div>
      )}

      {memories.length > 0 && (
        <div className="ace-bulk-bar">
          <label className="ace-checkbox-label">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleSelectVisible}
            />
            <span>
              {selectedIds.size > 0
                ? `${selectedIds.size} selected`
                : `Showing ${memories.length} of ${total}`}
            </span>
          </label>

          {selectedIds.size > 0 && (
            <div className="ace-inline-group">
              {confirmBulkDelete ? (
                <>
                  <button
                    type="button"
                    className="ace-btn ace-btn-danger ace-btn-sm"
                    onClick={() => void handleBulkDelete()}
                    disabled={isBulkDeleting}
                  >
                    {isBulkDeleting
                      ? 'Deleting...'
                      : `Confirm Delete (${selectedIds.size})`}
                  </button>
                  <button
                    type="button"
                    className="ace-btn ace-btn-ghost ace-btn-sm"
                    onClick={() => setConfirmBulkDelete(false)}
                    disabled={isBulkDeleting}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ace-btn ace-btn-danger-outline ace-btn-sm"
                  onClick={() => setConfirmBulkDelete(true)}
                >
                  Delete Selected ({selectedIds.size})
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="ace-stack-sm">
          <div className="ace-memory-card ace-skeleton-card" />
          <div className="ace-memory-card ace-skeleton-card" />
          <div className="ace-memory-card ace-skeleton-card" />
        </div>
      ) : memories.length === 0 ? (
        <div className="ace-empty-state">
          <strong>{hasActiveFilters ? 'No matching memories' : 'No stored memories yet'}</strong>
          <p>
            {hasActiveFilters
              ? 'Try clearing your search query or adjusting the category and platform filters.'
              : 'Chat on ChatGPT, Claude, or Gemini with auto-capture enabled, or add a memory manually.'}
          </p>
        </div>
      ) : (
        <div className="ace-stack-sm">
          {memories.map((item) => {
            const isSelected = selectedIds.has(item.id);
            const isDeleting = deletingSingleId === item.id;
            return (
              <article
                key={item.id}
                className={`ace-memory-card ${isSelected ? 'is-selected' : ''}`}
              >
                <div className="ace-memory-card-top">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelectOne(item.id)}
                    aria-label="Select memory"
                  />
                  <button
                    type="button"
                    className="ace-memory-content-btn"
                    onClick={() => setInspectedMemory(item)}
                  >
                    {item.content}
                  </button>
                </div>

                <div className="ace-memory-card-footer">
                  <div className="ace-badge-row">
                    <span className="ace-badge ace-badge-accent">
                      {MEMORY_CATEGORY_LABELS[item.category]}
                    </span>
                    <span className="ace-badge ace-badge-neutral">
                      {SOURCE_PLATFORM_LABELS[item.source_platform]}
                    </span>
                    <span className="ace-badge ace-badge-mono">
                      {formatPercent(item.confidence)}
                    </span>
                    <span className="ace-mono-muted">{formatRelativeTime(item.created_at)}</span>
                    {item.updated_at && <span className="ace-badge ace-badge-neutral">Edited</span>}
                  </div>

                  <div className="ace-inline-group">
                    <button
                      type="button"
                      className="ace-btn ace-btn-xs ace-btn-ghost"
                      onClick={() => setInspectedMemory(item)}
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      className="ace-btn ace-btn-xs ace-btn-danger-ghost"
                      onClick={() => void handleDeleteSingle(item.id)}
                      disabled={isDeleting}
                    >
                      {isDeleting ? '...' : 'Delete'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}

          {hasMore && (
            <div className="ace-pagination-row">
              <button
                type="button"
                className="ace-btn ace-btn-sm"
                onClick={() => void fetchMemories({ append: true, offset: memories.length })}
                disabled={isLoadingMore}
              >
                {isLoadingMore
                  ? 'Loading...'
                  : `Load More (${memories.length} of ${total})`}
              </button>
            </div>
          )}
        </div>
      )}

      {inspectedMemory && (
        <MemoryDetailModal
          memory={inspectedMemory}
          onClose={() => setInspectedMemory(null)}
          onSave={handleUpdateMemory}
          onDelete={handleDeleteSingle}
        />
      )}
    </div>
  );
}