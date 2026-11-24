export type IconFamily = 'Ionicons' | 'MaterialCommunityIcons';

export type BottomTabName = 'Device' | 'Location' | 'Family' | 'My';

export interface DeviceAlerts {
  deviceOn: number;
  missingPermissions: number;
}

export interface ChildDevice {
  id: string;
  name: string;
  childName: string;
  battery: number;
  wifiStatus: string;
  avatarBg: string;
  alerts: DeviceAlerts;
}

export interface FeatureItem {
  id: string;
  title: string;
  iconName: string;
  iconFamily: IconFamily;
  isPro?: boolean;
  hasWarning?: boolean;
  badgeCount?: number;
}

export interface QuickToolItem {
  id: string;
  label: string;
  actionName: string;
  iconName: string;
  iconFamily: IconFamily;
  iconColor: string;
  bgColor: string;
  isPro?: boolean;
}

export interface BottomTabItem {
  name: BottomTabName;
  icon: string;
  outline: string;
}

// Socket Event Payloads
export interface DeviceTelemetryPayload {
  deviceId: string;
  battery?: number;
  wifiStatus?: string;
  alerts?: Partial<DeviceAlerts>;
}
