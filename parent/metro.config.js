const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// Shared folder for global theme tokens and reusable modules.
const sharedRoot = path.resolve(__dirname, '../shared');

const config = {
  projectRoot: __dirname,

  watchFolders: [sharedRoot],

  resolver: {
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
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