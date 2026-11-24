export interface MissingPermissionItem {
  id: string;
  title: string;
  description: string;
  iconName: string;
  isGranted: boolean;
}

export const MOCK_MISSING_PERMISSIONS: MissingPermissionItem[] = [
  {
    id: 'perm-1',
    title: 'Usage Limits',
    description:
      "You haven't granted permission to Accessibility on the child's device",
    iconName: 'remove-circle-outline',
    isGranted: false,
  },
  {
    id: 'perm-2',
    title: 'Social Content Detection',
    description:
      "You haven't granted permission to Accessibility on the child's device",
    iconName: 'eye-outline',
    isGranted: false,
  },
  {
    id: 'perm-3',
    title: 'Website Restrictions',
    description:
      "You haven't granted permission to Accessibility on the child's device",
    iconName: 'globe-outline',
    isGranted: false,
  },
  {
    id: 'perm-4',
    title: 'Real-time Location',
    description:
      "You haven't granted permission to device location on the child's device.",
    iconName: 'location-outline',
    isGranted: false,
  },
];
