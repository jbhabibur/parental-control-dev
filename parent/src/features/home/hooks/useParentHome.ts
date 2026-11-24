import { useState, useCallback, useMemo, useEffect } from 'react';
import { Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEMO_DEVICES,
  getDeviceSupportFeatures,
  PARENT_HOME_QUERY_KEYS,
  SOCKET_EVENTS,
} from '../constants/parentHome.constants';
import { parentHomeService } from '../services/parentHome.service';
import { socketService } from '../../../services/socket';
import { authStorage } from '../../../services/api';
import { useAuth } from '../../../providers/AppProvider';
import {
  BottomTabName,
  ChildDevice,
  DeviceTelemetryPayload,
} from '../types/parentHome.types';
import { RootStackParamList } from '../../../navigation/types';

const formatCurrentTime = () =>
  new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

export function useParentHome() {
  const queryClient = useQueryClient();
  const { user, accessToken } = useAuth() as any;
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    DEMO_DEVICES[0].id,
  );
  const [deviceModalVisible, setDeviceModalVisible] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>('4:24 PM');
  const [activeTab, setActiveTab] = useState<BottomTabName>('Device');

  // React Query: Fetch & cache child devices (initialData keeps demo instant)
  const {
    data: devices = DEMO_DEVICES,
    isRefetching: refreshing,
    refetch,
  } = useQuery<ChildDevice[]>({
    queryKey: PARENT_HOME_QUERY_KEYS.devices,
    queryFn: parentHomeService.fetchChildDevices,
    initialData: DEMO_DEVICES,
    staleTime: 30_000,
  });

  // Derive active selected device directly from React Query cache
  const selectedDevice = useMemo(() => {
    return devices.find(d => d.id === selectedDeviceId) || devices[0];
  }, [devices, selectedDeviceId]);

  // Socket.io: Listen for real-time telemetry, device status, and pairing updates
  useEffect(() => {
    if (!user?.id) return;

    let isMounted = true;
    let activeSocket = socketService.getSocket();

    const handleTelemetryUpdate = (payload: DeviceTelemetryPayload) => {
      if (!isMounted) return;
      queryClient.setQueryData<ChildDevice[]>(
        PARENT_HOME_QUERY_KEYS.devices,
        (oldDevices = DEMO_DEVICES) =>
          oldDevices.map(device =>
            device.id === payload.deviceId
              ? {
                  ...device,
                  battery: payload.battery ?? device.battery,
                  wifiStatus: payload.wifiStatus ?? device.wifiStatus,
                  alerts: {
                    ...device.alerts,
                    ...payload.alerts,
                  },
                }
              : device,
          ),
      );
      setLastUpdated(formatCurrentTime());
    };

    const handleFamilySyncOrPaired = () => {
      if (!isMounted) return;
      queryClient.invalidateQueries({
        queryKey: PARENT_HOME_QUERY_KEYS.devices,
      });
      queryClient.invalidateQueries({ queryKey: ['bound-devices'] });
      setLastUpdated(formatCurrentTime());
    };

    const setupHomeSocket = async () => {
      if (!activeSocket || !activeSocket.connected) {
        const storedCreds = await (authStorage as any)?.getCredentials?.();
        const token =
          accessToken ||
          storedCreds?.accessToken ||
          (await (authStorage as any)?.getToken?.());

        if (token) {
          activeSocket = socketService.connect(token);
        }
      }

      if (activeSocket) {
        activeSocket.off(
          SOCKET_EVENTS.DEVICE_TELEMETRY_UPDATE,
          handleTelemetryUpdate,
        );
        activeSocket.on(
          SOCKET_EVENTS.DEVICE_TELEMETRY_UPDATE,
          handleTelemetryUpdate,
        );

        activeSocket.off('device:paired', handleFamilySyncOrPaired);
        activeSocket.on('device:paired', handleFamilySyncOrPaired);

        activeSocket.off('device:status', handleFamilySyncOrPaired);
        activeSocket.on('device:status', handleFamilySyncOrPaired);
      }
    };

    setupHomeSocket();

    return () => {
      isMounted = false;
      // Only remove listeners on unmount; keep shared socket alive across screens
      activeSocket?.off(
        SOCKET_EVENTS.DEVICE_TELEMETRY_UPDATE,
        handleTelemetryUpdate,
      );
      activeSocket?.off('device:paired', handleFamilySyncOrPaired);
      activeSocket?.off('device:status', handleFamilySyncOrPaired);
    };
  }, [user?.id, accessToken, queryClient]);

  // Pull-to-refresh triggers React Query refetch
  const onRefresh = useCallback(async () => {
    await refetch();
    setLastUpdated(formatCurrentTime());
  }, [refetch]);

  const handleSelectDevice = useCallback((device: ChildDevice) => {
    setSelectedDeviceId(device.id);
    setDeviceModalVisible(false);
  }, []);

  const handleActionPress = useCallback(
    (featureName: string, isPro?: boolean) => {
      const normalized = featureName.trim().toLowerCase();

      // Navigate to App Management screen
      if (normalized === 'app management') {
        navigation.navigate('AppManagement');
        return;
      }

      // Navigate to App Limits screen
      if (normalized === 'app limits' || normalized === 'screen time') {
        navigation.navigate('AppLimits');
        return;
      }

      // Navigate to Global Missing Permissions screen
      if (
        normalized === 'missing permissions' ||
        normalized === 'permissions' ||
        normalized === 'required permissions'
      ) {
        navigation.navigate('MissingPermissions');
        return;
      }

      if (isPro) {
        Alert.alert(
          'Pro Feature',
          `${featureName} requires a Premium subscription. Upgrade to unlock all monitoring tools.`,
          [{ text: 'Later', style: 'cancel' }, { text: 'Upgrade Now' }],
        );
      } else {
        Alert.alert(
          featureName,
          `Opening ${featureName} for ${selectedDevice.name}...`,
        );
      }
    },
    [navigation, selectedDevice.name],
  );

  const deviceSupportFeatures = useMemo(
    () => getDeviceSupportFeatures(selectedDevice.alerts.missingPermissions),
    [selectedDevice.alerts.missingPermissions],
  );

  return {
    devices,
    selectedDevice,
    deviceModalVisible,
    setDeviceModalVisible,
    refreshing,
    lastUpdated,
    activeTab,
    setActiveTab,
    onRefresh,
    handleSelectDevice,
    handleActionPress,
    deviceSupportFeatures,
  };
}
