import DeviceInfo from 'react-native-device-info';

export interface DevicePayload {
  hardwareId: string;
  deviceModel: string;
}

export const getDevicePayload = async (): Promise<DevicePayload> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const deviceModel = DeviceInfo.getModel();

  return {
    hardwareId,
    deviceModel,
  };
};
