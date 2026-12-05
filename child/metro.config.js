const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// ── Shared folder for global theme tokens ──
const sharedRoot = path.resolve(__dirname, '../shared');

const config = {
  watchFolders: [sharedRoot],
  resolver: {
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
    extraNodeModules: {
      '@shared': sharedRoot,
    },
    sourceExts: ['tsx', 'ts', 'jsx', 'js', 'json'],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
