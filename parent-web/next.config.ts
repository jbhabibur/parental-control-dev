import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const configDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(configDir, '../.env');

const loadRootEnv = (): Record<string, string> => {
  const envMap: Record<string, string> = {};
  try {
    if (!fs.existsSync(rootEnvPath)) return envMap;
    const content = fs.readFileSync(rootEnvPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key === 'SERVER_URL') {
        envMap.NEXT_PUBLIC_SERVER_URL = val.replace(/\/+$/, '');
      } else if (key.startsWith('NEXT_PUBLIC_')) {
        envMap[key] = val;
      }
    }
  } catch {
    // Ignore read errors
  }
  return envMap;
};

const rootEnv = loadRootEnv();
if (!rootEnv.NEXT_PUBLIC_SERVER_URL && process.env.SERVER_URL) {
  rootEnv.NEXT_PUBLIC_SERVER_URL = process.env.SERVER_URL.trim().replace(/\/+$/, '');
}

const nextConfig: NextConfig = {
  env: rootEnv,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
