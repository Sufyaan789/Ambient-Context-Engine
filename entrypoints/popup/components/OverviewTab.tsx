import {
  MEMORY_CATEGORY_LABELS,
  type HealthResponse,
  type MemoryCategory,
  type MemoryStatsResponse,
} from '../../../utils/apiTypes';
import type { PlatformActivityMap, SupportedPlatformId } from '../../../utils/config';
import type { ConnectionState, DashboardTab } from '../types';
import { formatRelativeTime } from '../utils/formatters';
import { PlatformStatusPanel } from './PlatformStatusPanel';

interface OverviewTabProps {
  connectionState: ConnectionState;
  connectionError: string | null;
  health: HealthResponse | null;
  stats: MemoryStatsResponse | null;
  isLoading: boolean;
  platformActivity: PlatformActivityMap;
  autoIngestEnabled: boolean;
  promptRefineEnabled: boolean;
  onToggleAutoIngest: (next: boolean) => Promise<void>;
  onTogglePromptRefine: (next: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigate: (tab: DashboardTab) => void;
}

const SUPPORTED_IDS: readonly SupportedPlatformId[] = ['chatgpt', 'claude', 'gemini'];

export function OverviewTab({
  connectionState,
  connectionError,
  health,
  stats,
  isLoading,
  platformActivity,
  autoIngestEnabled,
  promptRefineEnabled,
  onToggleAutoIngest,
  onTogglePromptRefine,
  onRefresh,
  onNavigate,
}: OverviewTabProps) {
  const detectedPlatformCount = SUPPORTED_IDS.filter((id) => {
    const act = platformActivity[id];
    const count = stats?.by_platform[id] ?? 0;
    return act.lastSeenAt !== null || act.lastIngestedAt !== null || count > 0;
  }).length;

  const sortedCategories = stats
    ? Object.entries(stats.by_category)
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
    : [];

  return (
    <div className="ace-stack">
      {connectionState === 'offline' && (
        <div className="ace-banner ace-banner-error" role="alert">
          <div className="ace-banner-body">
            <strong>Backend unreachable</strong>
            <p>
              {connectionError ??
                'Start the local FastAPI server (uvicorn app.main:app --port 8000) to view live metrics and manage memories.'}
            </p>
          </div>
          <div className="ace-banner-actions">
            <button type="button" className="ace-btn ace-btn-sm" onClick={() => void onRefresh()}>
              Retry
            </button>
            <button
              type="button"
              className="ace-btn ace-btn-sm ace-btn-ghost"
              onClick={() => onNavigate('settings')}
            >
              Settings
            </button>
          </div>
        </div>
      )}

      {!autoIngestEnabled && (
        <div className="ace-banner ace-banner-warning">
          <div className="ace-banner-body">
            <strong>Memory collection is paused</strong>
            <p>No conversation turns are being captured across open tabs.</p>
          </div>
          <button
            type="button"
            className="ace-btn ace-btn-sm"
            onClick={() => void onToggleAutoIngest(true)}
          >
            Resume
          </button>
        </div>
      )}

      <section className="ace-stats-grid" aria-label="Memory statistics">
        {isLoading && !stats ? (
          <>
            <div className="ace-stat-card ace-skeleton-card" />
            <div className="ace-stat-card ace-skeleton-card" />
            <div className="ace-stat-card ace-skeleton-card" />
            <div className="ace-stat-card ace-skeleton-card" />
          </>
        ) : (
          <>
            <div className="ace-stat-card">
              <span className="ace-stat-label">Stored Memories</span>
              <strong className="ace-stat-value">
                {stats ? stats.total_memories : '—'}
              </strong>
              <span className="ace-stat-sub">
                {stats
                  ? stats.last_memory_at
                    ? `Last added ${formatRelativeTime(stats.last_memory_at)}`
                    : 'No memories yet'
                  : 'Backend offline'}
              </span>
            </div>

            <div className="ace-stat-card">
              <span className="ace-stat-label">Added Recently</span>
              <strong className="ace-stat-value">
                {stats ? `${stats.recent_24h}` : '—'}
                {stats && <span className="ace-stat-unit"> / 24h</span>}
              </strong>
              <span className="ace-stat-sub">
                {stats ? `${stats.recent_7d} in last 7 days` : 'Backend offline'}
              </span>
            </div>

            <div className="ace-stat-card">
              <span className="ace-stat-label">AI Platforms</span>
              <strong className="ace-stat-value">3</strong>
              <span className="ace-stat-sub">
                {detectedPlatformCount} detected on this browser
              </span>
            </div>

            <div className="ace-stat-card">
              <span className="ace-stat-label">Backend &amp; LLM</span>
              <strong className="ace-stat-value ace-stat-value-sm">
                {health
                  ? health.llm_configured
                    ? 'Ready'
                    : 'No API Key'
                  : 'Offline'}
              </strong>
              <span className="ace-stat-sub ace-truncate" title={health?.model ?? ''}>
                {health ? health.model : 'Check local server'}
              </span>
            </div>
          </>
        )}
      </section>

      <section className="ace-card">
        <div className="ace-card-header">
          <h2 className="ace-section-title">Live Extension Controls</h2>
          <button
            type="button"
            className="ace-btn ace-btn-sm ace-btn-ghost"
            onClick={() => void onRefresh()}
            disabled={isLoading}
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        <div className="ace-toggle-list">
          <div className="ace-toggle-row">
            <div>
              <div className="ace-toggle-label">Automatic Memory Capture</div>
              <div className="ace-toggle-desc">
                Extract durable facts when turns complete on supported sites.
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

          <div className="ace-toggle-row">
            <div>
              <div className="ace-toggle-label">Inline Prompt Refinement (Alt + Enter)</div>
              <div className="ace-toggle-desc">
                Rewrite prompts directly inside the composer using retrieved memories.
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
        </div>
      </section>

      <PlatformStatusPanel
        platformActivity={platformActivity}
        memoriesByPlatform={stats?.by_platform ?? null}
      />

      {stats && sortedCategories.length > 0 && (
        <section className="ace-card">
          <div className="ace-card-header">
            <h2 className="ace-section-title">Top Memory Categories</h2>
            <button
              type="button"
              className="ace-btn ace-btn-sm ace-btn-ghost"
              onClick={() => onNavigate('memories')}
            >
              Manage All
            </button>
          </div>

          <div className="ace-category-bars">
            {sortedCategories.map(([catKey, count]) => {
              const label =
                MEMORY_CATEGORY_LABELS[catKey as MemoryCategory] ?? catKey;
              const pct =
                stats.total_memories > 0
                  ? Math.max(6, Math.round((count / stats.total_memories) * 100))
                  : 0;
              return (
                <div key={catKey} className="ace-bar-row">
                  <div className="ace-bar-meta">
                    <span>{label}</span>
                    <span className="ace-mono-muted">{count}</span>
                  </div>
                  <div className="ace-bar-track">
                    <div className="ace-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}