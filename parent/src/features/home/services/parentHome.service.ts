import { DEMO_DEVICES } from '../constants/parentHome.constants';
import { ChildDevice } from '../types/parentHome.types';

export const parentHomeService = {
  /**
   * Simulates fetching connected child devices from the backend API via React Query.
   */
  async fetchChildDevices(): Promise<ChildDevice[]> {
    return new Promise(resolve => {
      setTimeout(() => {
        resolve(DEMO_DEVICES);
      }, 600);
    });
  },
};
