export type AppAccessStatus = 'allow' | 'block' | 'partial';

export type UsageRangeFilter =
  | 'Today'
  | 'Yesterday'
  | 'Last 7 Days'
  | '15 Days'
  | '30 Days'
  | 'Custom';

export interface AppUsageMetrics {
  totalSeconds: number;
  comparedLastWeekSeconds: number;
  dailyAverageSeconds: number;
  notificationsCount: number;
  cellularDataBytes: string;
  weeklyChart: { day: string; minutes: number }[];
}

export interface ChildAppItem {
  id: string;
  name: string;
  packageName: string;
  category: 'Recently Added' | 'Business' | 'Social' | 'Entertainment';
  iconBg: string;
  iconName: string;
  lastUsedText?: string;
  status: AppAccessStatus;
  isAlwaysAllowed: boolean;
  version: string;
  ageRating: string;
  usageByRange: Record<UsageRangeFilter, AppUsageMetrics>;
}

// নিচের অংশটুকুও রাখুন যাতে বাকি স্ক্রিনগুলোতে এরর না দেয়
export interface MissingPermissionItem {
  id: string;
  title: string;
  description: string;
  iconName: string;
  isGranted: boolean;
}

export type LimitTypeOption = 'total' | 'individual' | 'downtime';

export type DayScheduleOption = 'everyday' | 'weekdays' | 'weekends' | 'custom';

export interface AppLimitPayload {
  remark: string;
  limitType: LimitTypeOption;
  daySchedule: DayScheduleOption;
  customDays: string[];
  dailyMinutes: number;
  downtimeStart: string;
  downtimeEnd: string;
  selectedAppIds: string[];
}
