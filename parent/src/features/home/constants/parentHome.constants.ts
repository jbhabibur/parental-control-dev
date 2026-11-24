import {
  BottomTabItem,
  ChildDevice,
  FeatureItem,
  QuickToolItem,
} from '../types/parentHome.types';

export const SOCKET_SERVER_URL = 'http://localhost:5000'; // Replace with your backend API/Socket URL

export const PARENT_HOME_QUERY_KEYS = {
  devices: ['parentHome', 'childDevices'] as const,
};

export const SOCKET_EVENTS = {
  JOIN_PARENT_ROOM: 'parent:join_room',
  DEVICE_TELEMETRY_UPDATE: 'device:telemetry_update',
  DEVICE_ALERT_CREATED: 'device:alert_created',
} as const;

export const DEMO_DEVICES: ChildDevice[] = [
  {
    id: '1',
    name: 'Xiaomi 23021RAAEG',
    childName: 'Ayaan',
    battery: 96,
    wifiStatus: 'Unknown',
    avatarBg: '#C4B5FD',
    alerts: {
      deviceOn: 1,
      missingPermissions: 7,
    },
  },
  {
    id: '2',
    name: 'Redmi Note 12',
    childName: 'Zara',
    battery: 74,
    wifiStatus: 'Home_WiFi_5G',
    avatarBg: '#FDE68A',
    alerts: {
      deviceOn: 0,
      missingPermissions: 2,
    },
  },
];

export const QUICK_REMOTE_TOOLS: QuickToolItem[] = [
  {
    id: 'qt1',
    label: 'Remote\nCamera',
    actionName: 'Remote Camera',
    iconName: 'camera',
    iconFamily: 'Ionicons',
    iconColor: '#2563EB',
    bgColor: '#DBEAFE',
    isPro: true,
  },
  {
    id: 'qt2',
    label: 'Screen\nMirroring',
    actionName: 'Screen Mirroring',
    iconName: 'binoculars',
    iconFamily: 'MaterialCommunityIcons',
    iconColor: '#D97706',
    bgColor: '#FEF3C7',
    isPro: true,
  },
  {
    id: 'qt3',
    label: 'One-Way\nAudio',
    actionName: 'One-Way Audio',
    iconName: 'headset',
    iconFamily: 'Ionicons',
    iconColor: '#059669',
    bgColor: '#D1FAE5',
    isPro: true,
  },
];

export const SCREEN_TIME_FEATURES: FeatureItem[] = [
  {
    id: 'st1',
    title: 'Instant Block',
    iconName: 'lock-closed-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
  {
    id: 'st2',
    title: 'Downtime',
    iconName: 'hourglass-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
  {
    id: 'st3',
    title: 'App Management',
    iconName: 'cube-outline',
    iconFamily: 'Ionicons',
    hasWarning: true,
  },
];

export const CONTENT_SAFETY_FEATURES: FeatureItem[] = [
  {
    id: 'cs1',
    title: 'Notification Monitoring',
    iconName: 'chatbox-ellipses-outline',
    iconFamily: 'Ionicons',
    hasWarning: true,
  },
  {
    id: 'cs2',
    title: 'Social Content Detection',
    iconName: 'eye-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
  {
    id: 'cs3',
    title: 'Inappropriate Image Detection',
    iconName: 'image-search-outline',
    iconFamily: 'MaterialCommunityIcons',
    isPro: true,
  },
  {
    id: 'cs4',
    title: 'Screen & Camera Snapshots',
    iconName: 'camera-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
  {
    id: 'cs5',
    title: 'Calls & SMS Monitoring',
    iconName: 'call-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
];

export const SAFE_BROWSING_FEATURES: FeatureItem[] = [
  {
    id: 'sb1',
    title: 'Website Restrictions',
    iconName: 'globe-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
  {
    id: 'sb2',
    title: 'Browsing History',
    iconName: 'time-outline',
    iconFamily: 'Ionicons',
    isPro: true,
  },
];

export const LOCATION_SAFETY_FEATURES: FeatureItem[] = [
  {
    id: 'ls1',
    title: 'Driving Detection',
    iconName: 'steering',
    iconFamily: 'MaterialCommunityIcons',
    isPro: true,
  },
  {
    id: 'ls2',
    title: 'SOS Settings',
    iconName: 'alert-circle-outline',
    iconFamily: 'Ionicons',
  },
];

export const getDeviceSupportFeatures = (
  missingPermissionsCount: number,
): FeatureItem[] => [
  {
    id: 'ds1',
    title: 'Check the Required Permissions',
    iconName: 'shield-checkmark-outline',
    iconFamily: 'Ionicons',
    badgeCount: missingPermissionsCount,
  },
  {
    id: 'ds2',
    title: 'Check Updates',
    iconName: 'arrow-up-circle-outline',
    iconFamily: 'Ionicons',
  },
  {
    id: 'ds3',
    title: 'Enable Augmented Supervision Mode',
    iconName: 'cellphone-lock',
    iconFamily: 'MaterialCommunityIcons',
    isPro: true,
  },
  {
    id: 'ds4',
    title: 'Open the Hidden Child App?',
    iconName: 'bulb-outline',
    iconFamily: 'Ionicons',
  },
];

export const BOTTOM_TABS: BottomTabItem[] = [
  { name: 'Device', icon: 'phone-portrait', outline: 'phone-portrait-outline' },
  { name: 'Location', icon: 'location', outline: 'location-outline' },
  { name: 'Family', icon: 'home', outline: 'home-outline' },
  { name: 'My', icon: 'person', outline: 'person-outline' },
];
