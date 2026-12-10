import React, { useEffect, useState } from 'react';
import { apiClient, ApiError } from '../../../utils/apiClient';
import {
  clearApiAuthToken,
  getApiAuthToken,
  setApiAuthToken,
} from '../../../utils/config';

export interface ApiAuthSectionProps {
  backendUrl?: string;
  onAuthChanged?: () => void;
}

export const ApiAuthSection: React.FC<ApiAuthSectionProps> = ({
  backendUrl,
  onAuthChanged,
}) => {
  const [tokenInput, setTokenInput] = useState('');
  const [hasStoredToken, setHasStoredToken] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void getApiAuthToken().then((existing) => {
      if (!active) {
        return;
      }
      setHasStoredToken(existing.length > 0);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) {
      setStatusMessage({
        kind: 'error',
        text: 'Enter a non-empty API token before saving.',
      });
      return;
    }

    setIsBusy(true);
    setStatusMessage(null);
    try {
      await setApiAuthToken(cleaned);
      setHasStoredToken(true);
      setTokenInput('');
      setStatusMessage({
        kind: 'success',
        text: 'API token saved to browser local storage.',
      });
      onAuthChanged?.();
    } catch {
      setStatusMessage({
        kind: 'error',
        text: 'Failed to save API token.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleClear = async (): Promise<void> => {
    setIsBusy(true);
    setStatusMessage(null);
    try {
      await clearApiAuthToken();
      setHasStoredToken(false);
      setTokenInput('');
      setStatusMessage({
        kind: 'info',
        text: 'API token cleared.',
      });
      onAuthChanged?.();
    } catch {
      setStatusMessage({
        kind: 'error',
        text: 'Failed to clear API token.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerify = async (): Promise<void> => {
    setIsBusy(true);
    setStatusMessage(null);
    try {
      const candidate = tokenInput.trim() || undefined;
      await apiClient.getBackendSettings(backendUrl, candidate);
      setStatusMessage({
        kind: 'success',
        text: 'Backend accepted authentication on protected routes.',
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setStatusMessage({
          kind: 'error',
          text: 'Authentication rejected (401). Check that your token matches API_AUTH_TOKEN.',
        });
      } else if (err instanceof ApiError && err.status === 429) {
        setStatusMessage({
          kind: 'error',
          text: 'Rate limited by backend. Wait a moment and retry.',
        });
      } else if (err instanceof ApiError && err.isNetworkError) {
        setStatusMessage({
          kind: 'error',
          text: 'Cannot reach backend to verify token.',
        });
      } else {
        setStatusMessage({
          kind: 'error',
          text: 'Could not verify token against backend.',
        });
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section className="ace-card ace-auth-section" aria-label="API Authentication">
      <div className="ace-auth-header">
        <h3 className="ace-section-title">API Access Token</h3>
        <span
          className={`ace-badge ${
            hasStoredToken ? 'ace-badge-ok' : 'ace-badge-muted'
          }`}
        >
          {hasStoredToken ? 'Configured' : 'Not set'}
        </span>
      </div>

      <p className="ace-helper-text">
        Required when the backend runs with <code>AUTH_ENABLED=true</code>. Stored
        locally in your browser profile and sent via <code>Authorization: Bearer</code>.
      </p>

      <form className="ace-auth-form" onSubmit={handleSave}>
        <input
          type="password"
          className="ace-input"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            hasStoredToken
              ? '•••••••••••••••• (enter new token to replace)'
              : 'Paste backend API_AUTH_TOKEN'
          }
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          disabled={isBusy}
          aria-label="API Access Token"
        />

        <div className="ace-auth-actions">
          <button
            type="submit"
            className="ace-btn ace-btn-primary"
            disabled={isBusy || tokenInput.trim().length === 0}
          >
            Save Token
          </button>
          <button
            type="button"
            className="ace-btn ace-btn-secondary"
            onClick={() => void handleVerify()}
            disabled={isBusy}
          >
            Verify
          </button>
          {hasStoredToken && (
            <button
              type="button"
              className="ace-btn ace-btn-danger-ghost"
              onClick={() => void handleClear()}
              disabled={isBusy}
            >
              Clear
            </button>
          )}
        </div>
      </form>

      {statusMessage && (
        <p
          className={`ace-inline-notice ace-inline-notice-${statusMessage.kind}`}
          role="status"
        >
          {statusMessage.text}
        </p>
      )}
    </section>
  );
};