import { NativeModules } from 'react-native';
import apiClient from '../api/client';
import { socket } from './socketService';

const { InstalledAppsModule } = NativeModules;

export interface InstalledAppItem {
  packageName: string;
  appName: string;
  isSystemApp: boolean;
  iconBase64?: string | null;
}

export const syncInstalledApps = async (hardwareId: string): Promise<void> => {
  try {
    if (!InstalledAppsModule?.getInstalledApps) return;

    const apps: InstalledAppItem[] =
      await InstalledAppsModule.getInstalledApps();

    if (socket.connected) {
      socket.emit('child:sync_apps', { hardwareId, installedApps: apps });
      return;
    }

    await apiClient.post('/child/apps/sync', {
      hardwareId,
      installedApps: apps,
    });
  } catch (error) {
    console.log('Failed to sync installed apps:', error);
  }
};
