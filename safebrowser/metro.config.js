const fs = require('node:fs');
const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const syncServerConfigFromRootEnv = () => {
  const rootEnvPath = path.resolve(__dirname, '../.env');
  const targetFile = path.resolve(__dirname, 'src/config/server.ts');

  let serverUrl = (process.env.SERVER_URL || '').trim().replace(/\/+$/, '');
  if (fs.existsSync(rootEnvPath)) {
    const content = fs.readFileSync(rootEnvPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = line.match(/^SERVER_URL\s*=\s*(.+)$/);
      if (match) {
        serverUrl = match[1].trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
        break;
      }
    }
  }

  if (!serverUrl) {
    throw new Error('[metro.config] SERVER_URL is missing in root .env');
  }

  const nextContent =
    `// Auto-generated dynamically from root .env by metro.config.js — do not hardcode URLs.\n` +
    `export const SERVER_URL = '${serverUrl}';\n` +
    `export const API_BASE_URL = \`\${SERVER_URL}/api\`;\n`;

  const prevContent = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, 'utf8') : '';
  if (prevContent !== nextContent) {
    fs.writeFileSync(targetFile, nextContent, 'utf8');
  }
};

syncServerConfigFromRootEnv();

// ── Shared folder for global theme tokens ──
const sharedRoot = path.resolve(__dirname, '../shared');


const config = {
  projectRoot: __dirname,

  watchFolders: [sharedRoot],

  resolver: {
    resolveRequest: (context, moduleName, platform) => {
      if (
        moduleName === '@shared' ||
        moduleName.startsWith('@shared/')
      ) {
        const relativePath =
          moduleName === '@shared'
            ? ''
            : moduleName.slice('@shared/'.length);

        const absolutePath = path.resolve(
          sharedRoot,
          relativePath
        );

        return context.resolveRequest(
          context,
          absolutePath,
          platform
        );
      }

      return context.resolveRequest(
        context,
        moduleName,
        platform
      );
    },

    sourceExts: ['tsx', 'ts', 'jsx', 'js', 'json'],
  },
};

module.exports = mergeConfig(
  getDefaultConfig(__dirname),
  config
);


module.exports = mergeConfig(getDefaultConfig(__dirname), config);
