import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../utils/apiClient';
import type { HealthResponse, MemoryStatsResponse, RefinementMode } from '../../utils/apiTypes';
import {
  getBackendUrl,
  getDefaultBackendUrl,
  getDefaultRefineMode,
  getExtensionFeatureFlags,
  getPlatformActivity,
  getRefineMode,
  setAutoIngestEnabled,
  setPromptRefineEnabled,
  setRefineMode,
  subscribeToConfigChanges,
  type PlatformActivityMap,
} from '../../utils/config';
import './App.css';
import { Header } from './components/Header';
import { MemoriesTab } from './components/MemoriesTab';
import { OverviewTab } from './components/OverviewTab';
import { RefineTab } from './components/RefineTab';
import { SettingsTab } from './components/SettingsTab';
import type { ConnectionState, DashboardTab } from './types';

const INITIAL_ACTIVITY: PlatformActivityMap = {
  chatgpt: { lastSeenAt: null, lastIngestedAt: null },
  claude: { lastSeenAt: null, lastIngestedAt: null },
  gemini: { lastSeenAt: null, lastIngestedAt: null },
};

export function App() {
  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [connectionState, setConnectionState] = useState<ConnectionState>('checking');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [stats, setStats] = useState<MemoryStatsResponse | null>(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(true);

  const [backendUrl, setBackendUrlState] = useState<string>(getDefaultBackendUrl());
  const [refineMode, setRefineModeState] = useState<RefinementMode>(getDefaultRefineMode());
  const [autoIngestEnabled, setAutoIngestState] = useState(true);
  const [promptRefineEnabled, setPromptRefineState] = useState(true);
  const [platformActivity, setPlatformActivity] = useState<PlatformActivityMap>(INITIAL_ACTIVITY);

  const refreshBackendData = useCallback(async () => {
    setIsLoadingDashboard(true);
    setConnectionError(null);
    try {
      const [healthResult, statsResult] = await Promise.all([
        apiClient.checkHealth(),
        apiClient.getStats(),
      ]);
      setHealth(healthResult);
      setStats(statsResult);
      setConnectionState('online');
    } catch (err: unknown) {
      setHealth(null);
      setStats(null);
      setConnectionState('offline');
      setConnectionError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the local Ambient Context Engine backend.',
      );
    } finally {
      setIsLoadingDashboard(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const hydrate = async (): Promise<void> => {
      const [url, mode, flags, activity] = await Promise.all([
        getBackendUrl(),
        getRefineMode(),
        getExtensionFeatureFlags(),
        getPlatformActivity(),
      ]);
      if (!active) {
        return;
      }
      setBackendUrlState(url);
      setRefineModeState(mode);
      setAutoIngestState(flags.autoIngestEnabled);
      setPromptRefineState(flags.promptRefineEnabled);
      setPlatformActivity(activity);
      await refreshBackendData();
    };
    void hydrate();

    const unsubscribe = subscribeToConfigChanges((changes) => {
      if (changes.autoIngestEnabled !== undefined) {
        setAutoIngestState(changes.autoIngestEnabled);
      }
      if (changes.promptRefineEnabled !== undefined) {
        setPromptRefineState(changes.promptRefineEnabled);
      }
      if (changes.refineMode !== undefined) {
        setRefineModeState(changes.refineMode);
      }
      if (changes.backendUrl !== undefined) {
        setBackendUrlState(changes.backendUrl);
      }
      if (changes.platformActivity !== undefined) {
        setPlatformActivity(changes.platformActivity);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshBackendData]);

  const handleToggleAutoIngest = async (next: boolean): Promise<void> => {
    setAutoIngestState(next);
    await setAutoIngestEnabled(next);
  };

  const handleTogglePromptRefine = async (next: boolean): Promise<void> => {
    setPromptRefineState(next);
    await setPromptRefineEnabled(next);
  };

  const handleChangeRefineMode = async (mode: RefinementMode): Promise<void> => {
    setRefineModeState(mode);
    await setRefineMode(mode);
  };

  const handleBackendUrlChanged = async (nextUrl: string): Promise<void> => {
    setBackendUrlState(nextUrl);
    await refreshBackendData();
  };

  const totalMemories = stats?.total_memories ?? health?.total_memories ?? null;

  return (
    <div className="ace-shell">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        connectionState={connectionState}
        autoIngestEnabled={autoIngestEnabled}
        totalMemories={totalMemories}
      />

      <main className="ace-main">
        {activeTab === 'overview' && (
          <OverviewTab
            connectionState={connectionState}
            connectionError={connectionError}
            health={health}
            stats={stats}
            isLoading={isLoadingDashboard}
            platformActivity={platformActivity}
            autoIngestEnabled={autoIngestEnabled}
            promptRefineEnabled={promptRefineEnabled}
            onToggleAutoIngest={handleToggleAutoIngest}
            onTogglePromptRefine={handleTogglePromptRefine}
            onRefresh={refreshBackendData}
            onNavigate={setActiveTab}
          />
        )}

        {activeTab === 'memories' && (
          <MemoriesTab onMemoriesMutated={refreshBackendData} />
        )}

        {activeTab === 'refine' && (
          <RefineTab
            refineMode={refineMode}
            onChangeRefineMode={handleChangeRefineMode}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            backendUrl={backendUrl}
            onBackendUrlChanged={handleBackendUrlChanged}
            refineMode={refineMode}
            onChangeRefineMode={handleChangeRefineMode}
            autoIngestEnabled={autoIngestEnabled}
            promptRefineEnabled={promptRefineEnabled}
            onToggleAutoIngest={handleToggleAutoIngest}
            onTogglePromptRefine={handleTogglePromptRefine}
            connectionState={connectionState}
            health={health}
            totalMemories={totalMemories}
            onNavigate={setActiveTab}
            onMemoriesCleared={refreshBackendData}
          />
        )}
      </main>
    </div>
  );
}

export default App;