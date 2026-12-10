import type { PlatformActivityMap, SupportedPlatformId } from '../../../utils/config';
import { formatRelativeTime, isWithinHours } from '../utils/formatters';

interface PlatformStatusPanelProps {
  platformActivity: PlatformActivityMap;
  memoriesByPlatform: Record<string, number> | null;
}

interface PlatformMeta {
  id: SupportedPlatformId;
  name: string;
  host: string;
}

const PLATFORMS: readonly PlatformMeta[] = [
  { id: 'chatgpt', name: 'ChatGPT', host: 'chatgpt.com' },
  { id: 'claude', name: 'Claude', host: 'claude.ai' },
  { id: 'gemini', name: 'Gemini', host: 'gemini.google.com' },
];

export function PlatformStatusPanel({
  platformActivity,
  memoriesByPlatform,
}: PlatformStatusPanelProps) {
  return (
    <section className="ace-card">
      <div className="ace-card-header">
        <div>
          <h2 className="ace-section-title">Supported AI Platforms</h2>
          <p className="ace-section-desc">
            Activity reflects observed conversation tabs and stored memories.
          </p>
        </div>
      </div>

      <div className="ace-platform-list">
        {PLATFORMS.map((platform) => {
          const activity = platformActivity[platform.id];
          const storedCount = memoriesByPlatform ? (memoriesByPlatform[platform.id] ?? 0) : null;
          const isRecentlyActive =
            isWithinHours(activity.lastSeenAt, 24) || isWithinHours(activity.lastIngestedAt, 24);
          const isDetected =
            activity.lastSeenAt !== null ||
            activity.lastIngestedAt !== null ||
            (storedCount !== null && storedCount > 0);

          const statusBadge = isRecentlyActive
            ? { label: 'Recently Active', className: 'ace-badge-success' }
            : isDetected
              ? { label: 'Detected', className: 'ace-badge-accent' }
              : { label: 'Supported', className: 'ace-badge-neutral' };

          return (
            <div key={platform.id} className="ace-platform-row">
              <div className="ace-platform-main">
                <div className="ace-platform-title-row">
                  <span className="ace-platform-name">{platform.name}</span>
                  <span className="ace-mono-muted">{platform.host}</span>
                </div>
                <div className="ace-platform-meta">
                  <span>
                    {storedCount === null
                      ? 'Memories: —'
                      : `${storedCount} ${storedCount === 1 ? 'memory' : 'memories'}`}
                  </span>
                  <span className="ace-sep">&middot;</span>
                  <span>Seen: {formatRelativeTime(activity.lastSeenAt)}</span>
                  <span className="ace-sep">&middot;</span>
                  <span>Captured: {formatRelativeTime(activity.lastIngestedAt)}</span>
                </div>
              </div>
              <span className={`ace-badge ${statusBadge.className}`}>{statusBadge.label}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}