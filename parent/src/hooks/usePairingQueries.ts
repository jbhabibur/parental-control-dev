import { useMutation, useQuery } from '@tanstack/react-query';
import { pairingApi } from '../services/pairing.api';

export function useBoundDevicesQuery(enabled = true) {
  return useQuery({
    queryKey: ['bound-devices'],
    queryFn: async () => {
      const res = await pairingApi.getBoundDevices();
      return res.data;
    },
    enabled,
  });
}

export function useGeneratePairingCodeMutation() {
  return useMutation({
    mutationFn: async () => {
      const res = await pairingApi.generateCode();
      return res.data;
    },
  });
}

export function useRecreatePairingCodeMutation() {
  return useMutation({
    mutationFn: async () => {
      const res = await pairingApi.recreateCode();
      return res.data;
    },
  });
}
