import type { ConnectionState, DashboardTab } from '../types';

interface HeaderProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  connectionState: ConnectionState;
  autoIngestEnabled: boolean;
  totalMemories: number | null;
}

const NAV_ITEMS: ReadonlyArray<{ id: DashboardTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'memories', label: 'Memories' },
  { id: 'refine', label: 'Refine' },
  { id: 'settings', label: 'Settings' },
];

export function Header({
  activeTab,
  onSelectTab,
  connectionState,
  autoIngestEnabled,
  totalMemories,
}: HeaderProps) {
  const statusLabel =
    connectionState === 'online'
      ? 'Online'
      : connectionState === 'checking'
        ? 'Checking'
        : 'Offline';

  return (
    <header className="ace-header">
      <div className="ace-header-top">
        <div className="ace-brand">
          <span className="ace-brand-mark" aria-hidden="true">
            AC
          </span>
          <div className="ace-brand-text">
            <h1 className="ace-title">Ambient Context Engine</h1>
            <span className="ace-subtitle">Local AI Memory &amp; Prompt Layer</span>
          </div>
        </div>

        <div className="ace-header-actions">
          {!autoIngestEnabled && (
            <button
              type="button"
              className="ace-pill ace-pill-warning"
              onClick={() => onSelectTab('settings')}
              title="Memory collection is paused. Click to manage in Settings."
            >
              <span className="ace-dot ace-dot-warning" />
              Paused
            </button>
          )}

          <span
            className={`ace-pill ace-pill-${connectionState}`}
            title={`Local FastAPI backend is ${statusLabel.toLowerCase()}`}
          >
            <span className={`ace-dot ace-dot-${connectionState}`} />
            {statusLabel}
          </span>

          <button
            type="button"
            className={`ace-icon-btn ${activeTab === 'settings' ? 'is-active' : ''}`}
            onClick={() => onSelectTab('settings')}
            title="Open Settings & Privacy"
            aria-label="Open Settings and Privacy"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </div>

      <nav className="ace-nav" aria-label="Dashboard sections">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`ace-nav-tab ${activeTab === item.id ? 'is-active' : ''}`}
            onClick={() => onSelectTab(item.id)}
          >
            <span>{item.label}</span>
            {item.id === 'memories' && totalMemories !== null && (
              <span className="ace-nav-count">{totalMemories}</span>
            )}
          </button>
        ))}
      </nav>
    </header>
  );
}