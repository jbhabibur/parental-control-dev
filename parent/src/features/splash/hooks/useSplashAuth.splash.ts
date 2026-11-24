import { useEffect } from 'react';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../navigation/types';
import { getAuthSession } from '../../auth/storage/authStorage.auth';

export function useSplashAuth(
    navigation: NativeStackNavigationProp<RootStackParamList, 'Splash'>,
) {
    useEffect(() => {
        let isMounted = true;

        const runCheck = async () => {
            try {
                const [session] = await Promise.all([
                    getAuthSession(),
                    new Promise<void>(resolve => setTimeout(resolve, 1200)),
                ]);

                if (!isMounted) {
                    return;
                }

                navigation.reset({
                    index: 0,
                    routes: [{ name: session.isLoggedIn ? 'Home' : 'Onboarding' }],
                });
            } catch {
                if (!isMounted) {
                    return;
                }
                navigation.reset({
                    index: 0,
                    routes: [{ name: 'Onboarding' }],
                });
            }
        };

        runCheck();

        return () => {
            isMounted = false;
        };
    }, [navigation]);
}