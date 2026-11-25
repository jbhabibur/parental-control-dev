import DeviceInfo from 'react-native-device-info';

export interface DevicePayload {
  hardwareId: string;
  deviceModel: string;
  deviceName: string;
}

export const getDevicePayload = async (): Promise<DevicePayload> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const deviceModel = DeviceInfo.getModel();
  const deviceName = await DeviceInfo.getDeviceName();

  return {
    hardwareId,
    deviceModel: deviceModel || 'Android Device',
    deviceName: deviceName || deviceModel || 'Child Android Device',
  };
};
