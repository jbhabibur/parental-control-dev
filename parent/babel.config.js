module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    [
      'module:react-native-dotenv',
      {
        moduleName: '@env',
        path: '../.env',
        allowUndefined: false,
      },
    ],
    // Keep worklets plugin last as required by Reanimated/Worklets.
    'react-native-worklets/plugin',
  ],
};