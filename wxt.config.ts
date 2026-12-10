import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'wxt';

const PLATFORM_HOST_PERMISSIONS = [
  'https://chatgpt.com/*',
  'https://*.chatgpt.com/*',
  'https://chat.openai.com/*',
  'https://claude.ai/*',
  'https://*.claude.ai/*',
  'https://gemini.google.com/*',
];

const DEV_LOCAL_HOST_PERMISSIONS = [
  'http://127.0.0.1/*',
  'http://localhost/*',
];

function readEnvValueFromFile(filePath: string, key: string): string | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const candidateKey = line.slice(0, eqIndex).trim();
    if (candidateKey !== key) {
      continue;
    }
    const rawValue = line.slice(eqIndex + 1).trim();
    return rawValue.replace(/^['"]|['"]$/g, '').trim();
  }
  return null;
}

function resolveBackendUrl(mode: string): string | null {
  const rootDir = process.cwd();
  const fromProcess = process.env.WXT_BACKEND_URL?.trim() || null;
  const fromBaseEnvFile = readEnvValueFromFile(
    path.join(rootDir, '.env'),
    'WXT_BACKEND_URL',
  );

  // Honor explicit shell/CI env vars, but do not let WXT's preloaded .env
  // shadow mode-specific files like .env.production.
  if (fromProcess && fromProcess !== fromBaseEnvFile) {
    return fromProcess;
  }

  const modeFiles =
    mode === 'production'
      ? ['.env.production.local', '.env.production']
      : ['.env.development.local', '.env.development', '.env.local', '.env'];

  for (const filename of modeFiles) {
    const found = readEnvValueFromFile(
      path.join(rootDir, filename),
      'WXT_BACKEND_URL',
    );
    if (found) {
      return found;
    }
  }

  return fromProcess;
}

function resolveBackendHostPermission(mode: string): string[] {
  const rawUrl = resolveBackendUrl(mode);
  const isProd = mode === 'production';

  if (!rawUrl) {
    if (isProd) {
      console.warn(
        '[ACE] Production build has no WXT_BACKEND_URL in .env.production. ' +
          'Localhost permissions are excluded; set WXT_BACKEND_URL=https://<your-host> before release.',
      );
      return [];
    }
    return DEV_LOCAL_HOST_PERMISSIONS;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`[ACE] Invalid WXT_BACKEND_URL: "${rawUrl}"`);
  }

  if (isProd) {
    const isLocalHost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1';
    if (parsed.protocol !== 'https:' || isLocalHost) {
      throw new Error(
        `[ACE] Production builds require a non-localhost https:// WXT_BACKEND_URL (received "${rawUrl}").`,
      );
    }
    return [`${parsed.origin}/*`];
  }

  const devPermissions = new Set<string>(DEV_LOCAL_HOST_PERMISSIONS);
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    devPermissions.add(`${parsed.origin}/*`);
  }
  return Array.from(devPermissions);
}

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: ({ mode }) => ({
    name: 'Ambient Context Engine (ACE)',
    description:
      'Cross-platform persistent AI memory and context-aware prompt refinement for ChatGPT, Claude, and Gemini.',
    permissions: ['storage'],
    host_permissions: [
      ...PLATFORM_HOST_PERMISSIONS,
      ...resolveBackendHostPermission(mode),
    ],
  }),
});