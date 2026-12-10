import { useEffect, useState } from 'react';
import {
  MEMORY_CATEGORY_LABELS,
  SOURCE_PLATFORM_LABELS,
  type MemoryCategory,
  type MemoryItem,
} from '../../../utils/apiTypes';
import { formatExactTimestamp, formatPercent } from '../utils/formatters';

interface MemoryDetailModalProps {
  memory: MemoryItem;
  onClose: () => void;
  onSave: (memoryId: string, updates: { content: string; category: MemoryCategory }) => Promise<void>;
  onDelete: (memoryId: string) => Promise<void>;
}

const CATEGORY_OPTIONS = Object.entries(MEMORY_CATEGORY_LABELS) as Array<
  [MemoryCategory, string]
>;

export function MemoryDetailModal({
  memory,
  onClose,
  onSave,
  onDelete,
}: MemoryDetailModalProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(memory.content);
  const [draftCategory, setDraftCategory] = useState<MemoryCategory>(memory.category);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraftContent(memory.content);
    setDraftCategory(memory.category);
  }, [memory]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSave = async (): Promise<void> => {
    const trimmed = draftContent.trim();
    if (!trimmed) {
      setError('Memory content cannot be blank.');
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      await onSave(memory.id, { content: trimmed, category: draftCategory });
      setIsEditing(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update memory.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    setError(null);
    setIsDeleting(true);
    try {
      await onDelete(memory.id);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="ace-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ace-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="ace-modal">
        <div className="ace-modal-header">
          <h2 id="ace-modal-title" className="ace-section-title">
            {isEditing ? 'Edit Memory' : 'Memory Details'}
          </h2>
          <button
            type="button"
            className="ace-btn ace-btn-sm ace-btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            Close
          </button>
        </div>

        <div className="ace-modal-body">
          {error && (
            <div className="ace-banner ace-banner-error" role="alert">
              <div className="ace-banner-body">{error}</div>
            </div>
          )}

          {isEditing ? (
            <div className="ace-form-stack">
              <label className="ace-field">
                <span className="ace-field-label">Content</span>
                <textarea
                  className="ace-textarea"
                  rows={4}
                  value={draftContent}
                  onChange={(event) => setDraftContent(event.target.value)}
                  disabled={isSaving}
                />
              </label>

              <label className="ace-field">
                <span className="ace-field-label">Category</span>
                <select
                  className="ace-select"
                  value={draftCategory}
                  onChange={(event) => setDraftCategory(event.target.value as MemoryCategory)}
                  disabled={isSaving}
                >
                  {CATEGORY_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <p className="ace-detail-content">{memory.content}</p>
          )}

          <dl className="ace-meta-grid">
            <div>
              <dt>Category</dt>
              <dd>{MEMORY_CATEGORY_LABELS[memory.category]}</dd>
            </div>
            <div>
              <dt>Platform</dt>
              <dd>{SOURCE_PLATFORM_LABELS[memory.source_platform]}</dd>
            </div>
            <div>
              <dt>Confidence</dt>
              <dd className="ace-mono">{formatPercent(memory.confidence)}</dd>
            </div>
            <div>
              <dt>Memory ID</dt>
              <dd className="ace-mono ace-truncate" title={memory.id}>
                {memory.id}
              </dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd className="ace-mono">{formatExactTimestamp(memory.created_at)}</dd>
            </div>
            <div>
              <dt>Last Updated</dt>
              <dd className="ace-mono">
                {memory.updated_at ? formatExactTimestamp(memory.updated_at) : 'Never edited'}
              </dd>
            </div>
            {memory.source_url && (
              <div className="ace-meta-full">
                <dt>Source URL</dt>
                <dd className="ace-mono ace-break-all">{memory.source_url}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="ace-modal-footer">
          {isEditing ? (
            <>
              <button
                type="button"
                className="ace-btn ace-btn-ghost"
                onClick={() => {
                  setIsEditing(false);
                  setDraftContent(memory.content);
                  setDraftCategory(memory.category);
                  setError(null);
                }}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ace-btn ace-btn-primary"
                onClick={() => void handleSave()}
                disabled={isSaving}
              >
                {isSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </>
          ) : (
            <>
              <div className="ace-inline-group">
                {confirmDelete ? (
                  <>
                    <button
                      type="button"
                      className="ace-btn ace-btn-danger"
                      onClick={() => void handleDelete()}
                      disabled={isDeleting}
                    >
                      {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      className="ace-btn ace-btn-ghost"
                      onClick={() => setConfirmDelete(false)}
                      disabled={isDeleting}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ace-btn ace-btn-danger-outline"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </button>
                )}
              </div>

              <button
                type="button"
                className="ace-btn ace-btn-primary"
                onClick={() => {
                  setConfirmDelete(false);
                  setIsEditing(true);
                }}
              >
                Edit Memory
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}