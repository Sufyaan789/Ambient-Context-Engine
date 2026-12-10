import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, ApiError } from '../../../utils/apiClient';
import {
  REFINEMENT_MODE_LABELS,
  type BackendSettingsResponse,
  type HealthResponse,
  type RefinementMode,
} from '../../../utils/apiTypes';
import {
  resetBackendUrl,
  setBackendUrl,
  validateBackendUrl,
} from '../../../utils/config';
import type { ConnectionState, DashboardTab } from '../types';
import { ApiAuthSection } from './ApiAuthSection';

interface SettingsTabProps {
  backendUrl: string;
  onBackendUrlChanged: (nextUrl: string) => Promise<void>;
  refineMode: RefinementMode;
  onChangeRefineMode: (mode: RefinementMode) => Promise<void>;
  autoIngestEnabled: boolean;
  promptRefineEnabled: boolean;
  onToggleAutoIngest: (next: boolean) => Promise<void>;
  onTogglePromptRefine: (next: boolean) => Promise<void>;
  connectionState: ConnectionState;
  health: HealthResponse | null;
  totalMemories: number | null;
  onNavigate: (tab: DashboardTab) => void;
  onMemoriesCleared: () => Promise<void>;
}

const MODES: readonly RefinementMode[] = ['balanced', 'detailed', 'minimal'];

function formatActionError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401 || err.status === 403) {
      return 'Authentication required. Save a valid API Access Token above and try again.';
    }
    if (err.status === 429) {
      return err.retryAfterSeconds
        ? `Rate limited by backend. Try again in ${err.retryAfterSeconds}s.`
        : 'Rate limited by backend. Please try again shortly.';
    }
    if (err.status === 503) {
      return 'Backend storage service is temporarily unavailable.';
    }
    if (err.isTimeout || err.status === 504) {
      return 'Request timed out waiting for the backend.';
    }
    return err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

export function SettingsTab({
  backendUrl,
  onBackendUrlChanged,
  refineMode,
  onChangeRefineMode,
  autoIngestEnabled,
  promptRefineEnabled,
  onToggleAutoIngest,
  onTogglePromptRefine,
  connectionState,
  health,
  totalMemories,
  onNavigate,
  onMemoriesCleared,
}: SettingsTabProps) {
  const [urlInput, setUrlInput] = useState(backendUrl);
  const [isSavingUrl, setIsSavingUrl] = useState(false);
  const [isTestingUrl, setIsTestingUrl] = useState(false);
  const [urlMessage, setUrlMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [urlWarning, setUrlWarning] = useState<string | null>(null);
  const [authRevision, setAuthRevision] = useState(0);

  // Backend runtime tuning (/settings)
  const [backendSettings, setBackendSettings] = useState<BackendSettingsResponse | null>(null);
  const [tuningAuthError, setTuningAuthError] = useState(false);
  const [topKInput, setTopKInput] = useState('5');
  const [minRelInput, setMinRelInput] = useState('0.25');
  const [minConfInput, setMinConfInput] = useState('0.65');
  const [backendModeInput, setBackendModeInput] = useState<RefinementMode>('balanced');
  const [isLoadingTuning, setIsLoadingTuning] = useState(false);
  const [isSavingTuning, setIsSavingTuning] = useState(false);
  const [tuningMessage, setTuningMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Clear all memories two-step confirmation
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [privacyMessage, setPrivacyMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setUrlInput(backendUrl);
  }, [backendUrl]);

  useEffect(() => {
    let active = true;
    const loadTuning = async (): Promise<void> => {
      if (connectionState !== 'online') {
        setBackendSettings(null);
        setTuningAuthError(false);
        return;
      }
      setIsLoadingTuning(true);
      setTuningAuthError(false);
      try {
        const fetched = await apiClient.getBackendSettings();
        if (!active) {
          return;
        }
        setBackendSettings(fetched);
        setTopKInput(String(fetched.retrieval_top_k));
        setMinRelInput(String(fetched.retrieval_min_relevance_score));
        setMinConfInput(String(fetched.ingest_min_confidence));
        setBackendModeInput(fetched.default_refine_mode);
      } catch (err: unknown) {
        if (active) {
          setBackendSettings(null);
          setTuningAuthError(
            err instanceof ApiError && (err.status === 401 || err.status === 403),
          );
        }
      } finally {
        if (active) {
          setIsLoadingTuning(false);
        }
      }
    };
    void loadTuning();
    return () => {
      active = false;
    };
  }, [connectionState, backendUrl, authRevision]);

  const handleSaveUrl = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const check = validateBackendUrl(urlInput);
    if (!check.valid || !check.normalizedUrl) {
      setUrlWarning(null);
      setUrlMessage({
        kind: 'error',
        text: check.error ?? 'Invalid backend URL.',
      });
      return;
    }

    setIsSavingUrl(true);
    setUrlMessage(null);
    setUrlWarning(check.warning ?? null);
    try {
      const saved = await setBackendUrl(check.normalizedUrl);
      setUrlInput(saved);
      await onBackendUrlChanged(saved);
      setUrlMessage({ kind: 'success', text: `Saved backend URL (${saved}).` });
    } catch (err: unknown) {
      setUrlMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Invalid backend URL.',
      });
    } finally {
      setIsSavingUrl(false);
    }
  };

  const handleResetUrl = async (): Promise<void> => {
    setIsSavingUrl(true);
    setUrlMessage(null);
    setUrlWarning(null);
    try {
      const defaultUrl = await resetBackendUrl();
      setUrlInput(defaultUrl);
      await onBackendUrlChanged(defaultUrl);
      setUrlMessage({ kind: 'success', text: `Reset to default (${defaultUrl}).` });
    } finally {
      setIsSavingUrl(false);
    }
  };

  const handleTestConnection = async (): Promise<void> => {
    const check = validateBackendUrl(urlInput);
    if (!check.valid || !check.normalizedUrl) {
      setUrlWarning(null);
      setUrlMessage({
        kind: 'error',
        text: check.error ?? 'Invalid backend URL.',
      });
      return;
    }

    setIsTestingUrl(true);
    setUrlMessage(null);
    setUrlWarning(check.warning ?? null);
    try {
      const healthCheck = await apiClient.checkHealth(check.normalizedUrl);
      setUrlMessage({
        kind: 'success',
        text: `Connected: ${healthCheck.model} (${healthCheck.total_memories} memories).`,
      });
    } catch (err: unknown) {
      setUrlMessage({
        kind: 'error',
        text: formatActionError(err, 'Connection test failed.'),
      });
    } finally {
      setIsTestingUrl(false);
    }
  };

  const handleAuthChanged = (): void => {
    setAuthRevision((prev) => prev + 1);
    void onBackendUrlChanged(backendUrl);
  };

  const handleSaveBackendTuning = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const topK = Number.parseInt(topKInput, 10);
    const minRel = Number.parseFloat(minRelInput);
    const minConf = Number.parseFloat(minConfInput);

    if (Number.isNaN(topK) || topK < 1 || topK > 20) {
      setTuningMessage({ kind: 'error', text: 'Top-K must be an integer between 1 and 20.' });
      return;
    }
    if (Number.isNaN(minRel) || minRel < 0 || minRel > 1) {
      setTuningMessage({ kind: 'error', text: 'Min relevance score must be between 0.0 and 1.0.' });
      return;
    }
    if (Number.isNaN(minConf) || minConf < 0 || minConf > 1) {
      setTuningMessage({ kind: 'error', text: 'Min confidence must be between 0.0 and 1.0.' });
      return;
    }

    setIsSavingTuning(true);
    setTuningMessage(null);
    try {
      const updated = await apiClient.updateBackendSettings({
        default_refine_mode: backendModeInput,
        retrieval_top_k: topK,
        retrieval_min_relevance_score: minRel,
        ingest_min_confidence: minConf,
      });
      setBackendSettings(updated);
      setTuningMessage({ kind: 'success', text: 'Backend runtime settings updated.' });
    } catch (err: unknown) {
      setTuningMessage({
        kind: 'error',
        text: formatActionError(err, 'Failed to update backend settings.'),
      });
    } finally {
      setIsSavingTuning(false);
    }
  };

  const handleClearAll = async (): Promise<void> => {
    setIsClearingAll(true);
    setPrivacyMessage(null);
    try {
      const result = await apiClient.clearAllMemories();
      setConfirmClearAll(false);
      setPrivacyMessage({
        kind: 'success',
        text: `Cleared ${result.deleted_count} stored ${result.deleted_count === 1 ? 'memory' : 'memories'}.`,
      });
      await onMemoriesCleared();
    } catch (err: unknown) {
      setPrivacyMessage({
        kind: 'error',
        text: formatActionError(err, 'Failed to clear memories.'),
      });
    } finally {
      setIsClearingAll(false);
    }
  };

  return (
    <div className="ace-stack">
      {/* Capture & Refinement Controls */}
      <section className="ace-card ace-form-stack">
        <h2 className="ace-section-title">Refinement &amp; Capture Settings</h2>

        <div className="ace-field">
          <span className="ace-field-label">Default Alt + Enter Refinement Mode</span>
          <div className="ace-segmented" role="group" aria-label="Default refinement mode">
            {MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                className={`ace-segmented-btn ${refineMode === mode ? 'is-active' : ''}`}
                onClick={() => void onChangeRefineMode(mode)}
              >
                {REFINEMENT_MODE_LABELS[mode]}
              </button>
            ))}
          </div>
        </div>

        <div className="ace-toggle-list">
          <div className="ace-toggle-row">
            <div>
              <div className="ace-toggle-label">Inline Alt + Enter Refinement</div>
              <div className="ace-toggle-desc">
                Applies immediately on open ChatGPT, Claude, and Gemini tabs.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={promptRefineEnabled}
              className={`ace-switch ${promptRefineEnabled ? 'is-on' : ''}`}
              onClick={() => void onTogglePromptRefine(!promptRefineEnabled)}
            >
              <span className="ace-switch-thumb" />
            </button>
          </div>

          <div className="ace-toggle-row">
            <div>
              <div className="ace-toggle-label">Automatic Memory Ingestion</div>
              <div className="ace-toggle-desc">
                Captures completed conversation turns in the background.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoIngestEnabled}
              className={`ace-switch ${autoIngestEnabled ? 'is-on' : ''}`}
              onClick={() => void onToggleAutoIngest(!autoIngestEnabled)}
            >
              <span className="ace-switch-thumb" />
            </button>
          </div>
        </div>
      </section>

      {/* Backend Connection */}
      <section className="ace-card ace-form-stack">
        <div className="ace-card-header">
          <h2 className="ace-section-title">Backend Connection</h2>
          <span className={`ace-pill ace-pill-${connectionState}`}>
            <span className={`ace-dot ace-dot-${connectionState}`} />
            {connectionState === 'online'
              ? 'Connected'
              : connectionState === 'checking'
                ? 'Checking'
                : 'Offline'}
          </span>
        </div>

        <form className="ace-form-stack" onSubmit={(event) => void handleSaveUrl(event)}>
          <label className="ace-field">
            <span className="ace-field-label">FastAPI Backend URL</span>
            <input
              type="url"
              className="ace-input ace-mono"
              value={urlInput}
              onChange={(event) => setUrlInput(event.target.value)}
              placeholder="http://127.0.0.1:8000"
              disabled={isSavingUrl}
            />
          </label>

          <div className="ace-inline-group">
            <button
              type="submit"
              className="ace-btn ace-btn-primary ace-btn-sm"
              disabled={isSavingUrl}
            >
              {isSavingUrl ? 'Saving...' : 'Save URL'}
            </button>
            <button
              type="button"
              className="ace-btn ace-btn-sm"
              onClick={() => void handleTestConnection()}
              disabled={isTestingUrl}
            >
              {isTestingUrl ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              type="button"
              className="ace-btn ace-btn-sm ace-btn-ghost"
              onClick={() => void handleResetUrl()}
              disabled={isSavingUrl}
            >
              Reset
            </button>
          </div>
        </form>

        {urlWarning && (
          <p className="ace-inline-notice ace-inline-notice-info" role="status">
            {urlWarning}
          </p>
        )}

        {urlMessage && (
          <div className={`ace-banner ace-banner-${urlMessage.kind}`}>
            <div className="ace-banner-body">{urlMessage.text}</div>
          </div>
        )}

        {health && (
          <dl className="ace-meta-grid ace-meta-compact">
            <div>
              <dt>Model</dt>
              <dd className="ace-mono">{health.model}</dd>
            </div>
            <div>
              <dt>LLM API</dt>
              <dd>{health.llm_configured ? 'Configured' : 'Missing GROQ_API_KEY'}</dd>
            </div>
          </dl>
        )}
      </section>

      {/* API Access Token (Bearer Auth) */}
      <ApiAuthSection backendUrl={backendUrl} onAuthChanged={handleAuthChanged} />

      {/* Safe Backend Runtime Tuning */}
      <section className="ace-card ace-form-stack">
        <div className="ace-card-header">
          <div>
            <h2 className="ace-section-title">Backend Runtime Tuning</h2>
            <p className="ace-section-desc">
              Non-sensitive retrieval and extraction thresholds synced with FastAPI.
            </p>
          </div>
        </div>

        {connectionState !== 'online' ? (
          <p className="ace-muted-note">
            Connect to the backend to inspect or adjust runtime thresholds.
          </p>
        ) : tuningAuthError ? (
          <div className="ace-banner ace-banner-error">
            <div className="ace-banner-body">
              Authentication required to read or update runtime tuning. Save your API Access Token
              above.
            </div>
          </div>
        ) : isLoadingTuning && !backendSettings ? (
          <div className="ace-skeleton-line" />
        ) : (
          <form
            className="ace-form-stack"
            onSubmit={(event) => void handleSaveBackendTuning(event)}
          >
            <div className="ace-tuning-grid">
              <label className="ace-field">
                <span className="ace-field-label">Retrieval Top-K (1–20)</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  className="ace-input ace-mono"
                  value={topKInput}
                  onChange={(event) => setTopKInput(event.target.value)}
                />
              </label>

              <label className="ace-field">
                <span className="ace-field-label">Min Relevance (0–1)</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  className="ace-input ace-mono"
                  value={minRelInput}
                  onChange={(event) => setMinRelInput(event.target.value)}
                />
              </label>

              <label className="ace-field">
                <span className="ace-field-label">Ingest Confidence (0–1)</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  className="ace-input ace-mono"
                  value={minConfInput}
                  onChange={(event) => setMinConfInput(event.target.value)}
                />
              </label>

              <label className="ace-field">
                <span className="ace-field-label">Backend Default Mode</span>
                <select
                  className="ace-select ace-select-sm"
                  value={backendModeInput}
                  onChange={(event) =>
                    setBackendModeInput(event.target.value as RefinementMode)
                  }
                >
                  {MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {REFINEMENT_MODE_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="ace-inline-group">
              <button
                type="submit"
                className="ace-btn ace-btn-primary ace-btn-sm"
                disabled={isSavingTuning}
              >
                {isSavingTuning ? 'Applying...' : 'Apply Runtime Settings'}
              </button>
            </div>

            {tuningMessage && (
              <div className={`ace-banner ace-banner-${tuningMessage.kind}`}>
                <div className="ace-banner-body">{tuningMessage.text}</div>
              </div>
            )}
          </form>
        )}
      </section>

      {/* Privacy & Data Controls */}
      <section className="ace-card ace-form-stack">
        <h2 className="ace-section-title">Privacy &amp; Data Controls</h2>

        <div className="ace-privacy-actions">
          <div className="ace-privacy-row">
            <div>
              <div className="ace-toggle-label">
                {autoIngestEnabled ? 'Memory Collection Active' : 'Memory Collection Paused'}
              </div>
              <div className="ace-toggle-desc">
                Immediately stops or resumes background turn capture across all open tabs.
              </div>
            </div>
            <button
              type="button"
              className={`ace-btn ace-btn-sm ${
                autoIngestEnabled ? 'ace-btn-warning' : 'ace-btn-primary'
              }`}
              onClick={() => void onToggleAutoIngest(!autoIngestEnabled)}
            >
              {autoIngestEnabled ? 'Pause Collection' : 'Resume Collection'}
            </button>
          </div>

          <div className="ace-privacy-row">
            <div>
              <div className="ace-toggle-label">Inspect Stored Memories</div>
              <div className="ace-toggle-desc">
                Search, edit, or selectively delete individual memories.
              </div>
            </div>
            <button
              type="button"
              className="ace-btn ace-btn-sm"
              onClick={() => onNavigate('memories')}
            >
              Manage Memories
            </button>
          </div>

          <div className="ace-danger-zone">
            <div>
              <div className="ace-toggle-label">Clear All Stored Memories</div>
              <div className="ace-toggle-desc">
                Permanently deletes every record in your local ChromaDB collection.
              </div>
            </div>

            {!confirmClearAll ? (
              <button
                type="button"
                className="ace-btn ace-btn-sm ace-btn-danger-outline"
                onClick={() => {
                  setPrivacyMessage(null);
                  setConfirmClearAll(true);
                }}
                disabled={connectionState !== 'online' || totalMemories === 0}
              >
                Clear All Memories
              </button>
            ) : (
              <div className="ace-confirm-box">
                <p>
                  Permanently delete{' '}
                  <strong>
                    {totalMemories !== null ? `${totalMemories} stored` : 'all stored'}
                  </strong>{' '}
                  memories? This action cannot be undone.
                </p>
                <div className="ace-inline-group">
                  <button
                    type="button"
                    className="ace-btn ace-btn-sm ace-btn-danger"
                    onClick={() => void handleClearAll()}
                    disabled={isClearingAll}
                  >
                    {isClearingAll ? 'Clearing...' : 'Yes, Permanently Delete All'}
                  </button>
                  <button
                    type="button"
                    className="ace-btn ace-btn-sm ace-btn-ghost"
                    onClick={() => setConfirmClearAll(false)}
                    disabled={isClearingAll}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {privacyMessage && (
          <div className={`ace-banner ace-banner-${privacyMessage.kind}`}>
            <div className="ace-banner-body">{privacyMessage.text}</div>
          </div>
        )}

        <div className="ace-disclosure">
          <strong>How ACE handles your data</strong>
          <ul>
            <li>
              <strong>Extraction:</strong> Only concise, durable facts (tech stack, coding preferences,
              project context) are saved — not raw full conversation transcripts.
            </li>
            <li>
              <strong>Processing:</strong> Completed turns and refinement prompts are sent from the
              extension to your configured FastAPI backend, which calls the configured Groq model
              for extraction and rewriting.
            </li>
            <li>
              <strong>Local storage:</strong> Extracted memories and embeddings are stored in
              ChromaDB on your backend host. Extension toggles, backend URL, API token, and
              lightweight platform timestamps stay in <code>browser.storage.local</code>.
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}