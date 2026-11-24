import { Alert } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  devicePairingService,
  CompletePairingParams,
} from '../services/devicePairing.service';
import { socketManager } from '../../../services/socket';
import { useAppContext } from '../../../providers/AppProvider';

export function useCompletePairing() {
  const { setBoundParent, setGuardianEmail } = useAppContext();

  const mutation = useMutation({
    mutationFn: (params: CompletePairingParams) =>
      devicePairingService.completePairing(params),
    onSuccess: data => {
      if (data.parent) {
        const contact = data.parent.email || data.parent.phone || '';
        setGuardianEmail(contact);
        setBoundParent({
          ...data.parent,
          bindingMessage: data.bindingMessage,
        });
      }

      if (data.accessToken) {
        const socket = socketManager.connect(data.accessToken);

        // Ensure child joins `device:${device.id}` room for real-time updates
        if (data.device?.id) {
          socket.emit('join:device', { deviceId: data.device.id });
        }

        socket.on('parent:bound', payload => {
          if (payload?.parent) {
            const contact = payload.parent.email || payload.parent.phone || '';
            setGuardianEmail(contact);
            setBoundParent({
              ...payload.parent,
              bindingMessage: payload.message,
            });
          }
        });
      }
    },
    onError: (error: any) => {
      Alert.alert(
        'Pairing Error',
        error.message || 'Could not complete device pairing.',
      );
    },
  });

  const submitPairing = (
    params: CompletePairingParams,
    onSuccess?: (data: any) => void,
    onError?: (error: any) => void,
  ) => {
    mutation.mutate(params, {
      onSuccess: data => {
        if (onSuccess) onSuccess(data);
      },
      onError: err => {
        if (onError) onError(err);
      },
    });
  };

  return {
    isSubmitting: mutation.isPending,
    submitPairing,
    pairingData: mutation.data,
    error: mutation.error,
  };
}

export function useChildBindingStatus(enabled = true) {
  return useQuery({
    queryKey: ['child-binding-status'],
    queryFn: () => devicePairingService.getBindingStatus(),
    enabled,
  });
}
