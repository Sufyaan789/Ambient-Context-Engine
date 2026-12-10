import { useState, type FormEvent } from 'react';
import { apiClient } from '../../../utils/apiClient';
import {
  MEMORY_CATEGORY_LABELS,
  REFINEMENT_MODE_LABELS,
  SOURCE_PLATFORM_LABELS,
  type MemoryCategory,
  type RefineResponse,
  type RefinementMode,
} from '../../../utils/apiTypes';
import { formatPercent } from '../utils/formatters';

interface RefineTabProps {
  refineMode: RefinementMode;
  onChangeRefineMode: (mode: RefinementMode) => Promise<void>;
}

const MODES: readonly RefinementMode[] = ['balanced', 'detailed', 'minimal'];
const CATEGORY_OPTIONS = Object.entries(MEMORY_CATEGORY_LABELS) as Array<
  [MemoryCategory, string]
>;

export function RefineTab({ refineMode, onChangeRefineMode }: RefineTabProps) {
  const [rawPrompt, setRawPrompt] = useState('');
  const [categoryScope, setCategoryScope] = useState<MemoryCategory | ''>('');
  const [result, setResult] = useState<RefineResponse | null>(null);
  const [isRefining, setIsRefining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = rawPrompt.trim();
    if (!trimmed) {
      setError('Enter a raw prompt to refine.');
      return;
    }

    setIsRefining(true);
    setError(null);
    setCopied(false);

    try {
      const response = await apiClient.refinePrompt({
        prompt: trimmed,
        mode: refineMode,
        categories: categoryScope ? [categoryScope] : undefined,
      });
      setResult(response);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to refine prompt.');
    } finally {
      setIsRefining(false);
    }
  };

  const handleCopy = async (): Promise<void> => {
    if (!result) {
      return;
    }
    try {
      await navigator.clipboard.writeText(result.optimized_prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Clipboard access was denied.');
    }
  };

  return (
    <div className="ace-stack">
      <form className="ace-card ace-form-stack" onSubmit={(event) => void handleSubmit(event)}>
        <div className="ace-card-header">
          <div>
            <h2 className="ace-section-title">Prompt Refinement Playground</h2>
            <p className="ace-section-desc">
              Test retrieval and prompt rewriting with your local memories.
            </p>
          </div>
        </div>

        <label className="ace-field">
          <span className="ace-field-label">Raw Prompt</span>
          <textarea
            className="ace-textarea"
            rows={4}
            placeholder="Write a quick rough prompt..."
            value={rawPrompt}
            onChange={(event) => setRawPrompt(event.target.value)}
            disabled={isRefining}
          />
        </label>

        <div className="ace-refine-controls">
          <div className="ace-field">
            <span className="ace-field-label">Refinement Mode</span>
            <div className="ace-segmented" role="group" aria-label="Refinement mode">
              {MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`ace-segmented-btn ${refineMode === mode ? 'is-active' : ''}`}
                  onClick={() => void onChangeRefineMode(mode)}
                  disabled={isRefining}
                >
                  {REFINEMENT_MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          </div>

          <label className="ace-field">
            <span className="ace-field-label">Category Scope</span>
            <select
              className="ace-select ace-select-sm"
              value={categoryScope}
              onChange={(event) => setCategoryScope(event.target.value as MemoryCategory | '')}
              disabled={isRefining}
            >
              <option value="">All Categories</option>
              {CATEGORY_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="ace-form-footer">
          <span className="ace-hint">Tip: Press Alt + Enter inside ChatGPT, Claude, or Gemini.</span>
          <button
            type="submit"
            className="ace-btn ace-btn-primary"
            disabled={isRefining || !rawPrompt.trim()}
          >
            {isRefining ? 'Refining...' : 'Refine Prompt'}
          </button>
        </div>
      </form>

      {error && (
        <div className="ace-banner ace-banner-error" role="alert">
          <div className="ace-banner-body">{error}</div>
        </div>
      )}

      {result && (
        <section className="ace-card ace-stack-sm">
          <div className="ace-card-header">
            <div className="ace-badge-row">
              <h3 className="ace-section-title">Optimized Prompt</h3>
              <span className="ace-badge ace-badge-accent">
                {REFINEMENT_MODE_LABELS[result.mode]}
              </span>
              <span className="ace-badge ace-badge-neutral">
                {result.memories_used} {result.memories_used === 1 ? 'memory' : 'memories'}
              </span>
            </div>
            <button
              type="button"
              className="ace-btn ace-btn-sm"
              onClick={() => void handleCopy()}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>

          {result.fallback_used && (
            <div className="ace-banner ace-banner-warning">
              <div className="ace-banner-body">
                No relevant memories passed retrieval thresholds. Output was refined without memory injection.
              </div>
            </div>
          )}

          <pre className="ace-output-box">{result.optimized_prompt}</pre>

          {result.retrieved_memories.length > 0 && (
            <div className="ace-stack-xs">
              <span className="ace-field-label">Retrieved Context</span>
              {result.retrieved_memories.map((mem) => (
                <div key={mem.id} className="ace-retrieved-card">
                  <p className="ace-retrieved-text">{mem.content}</p>
                  <div className="ace-badge-row">
                    <span className="ace-badge ace-badge-accent">
                      {MEMORY_CATEGORY_LABELS[mem.category]}
                    </span>
                    <span className="ace-badge ace-badge-neutral">
                      {SOURCE_PLATFORM_LABELS[mem.source_platform]}
                    </span>
                    <span className="ace-badge ace-badge-mono">
                      Relevance {formatPercent(mem.relevance_score)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}