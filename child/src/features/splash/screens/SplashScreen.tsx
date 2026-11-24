import React, { useCallback } from 'react';
import { View, Text } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../../types/navigation';
import { SplashLogo } from '../components/SplashLogo';
import { useSplashTimer } from '../hooks/useSplashTimer';
import { styles } from '../styles/splashScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Splash'>;

export default function SplashScreen({ navigation }: Props) {
    const handleSplashComplete = useCallback(() => {
        navigation.replace('GuardianConsent');
    }, [navigation]);

    useSplashTimer({
        delayMs: 1800,
        onComplete: handleSplashComplete,
    });

    return (
        <View style={styles.container}>
            <SplashLogo />

            <View style={styles.bottomTextBox}>
                <Text style={styles.brandTitle}>AirDroid Kids</Text>
                <Text style={styles.subtitle}>
                    Safeguard your kids, online and in real life
                </Text>
            </View>
        </View>
    );
}