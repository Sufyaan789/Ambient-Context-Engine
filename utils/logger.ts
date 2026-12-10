export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const IS_DEV = Boolean(import.meta.env.DEV);

/**
 * Creates a dev-only logger prefixed with `[ACE][scope]`.
 * Never logs raw prompt or response bodies; callers should only pass
 * structural metadata (counts, keys, lengths, status codes).
 */
export function createLogger(scope: string): Logger {
  const prefix = `[ACE][${scope}]`;

  const emit = (
    method: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    meta?: Record<string, unknown>,
  ): void => {
    if (!IS_DEV) {
      return;
    }

    if (meta && Object.keys(meta).length > 0) {
      console[method](`${prefix} ${message}`, meta);
      return;
    }

    console[method](`${prefix} ${message}`);
  };

  return {
    debug: (message, meta) => emit('debug', message, meta),
    info: (message, meta) => emit('info', message, meta),
    warn: (message, meta) => emit('warn', message, meta),
    error: (message, meta) => emit('error', message, meta),
  };
}