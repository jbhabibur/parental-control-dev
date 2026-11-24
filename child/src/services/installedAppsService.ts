import { NativeModules } from 'react-native';
import apiClient from '../api/client';

const { InstalledAppsModule } = NativeModules;

export interface InstalledAppItem {
  packageName: string;
  appName: string;
  isSystemApp: boolean;
}

export const syncInstalledApps = async (hardwareId: string): Promise<void> => {
  try {
    const apps: InstalledAppItem[] =
      await InstalledAppsModule.getInstalledApps();

    await apiClient.post('/child/apps/sync', {
      hardwareId,
      installedApps: apps,
    });
  } catch (error) {
    console.log('Failed to sync installed apps:', error);
  }
};
