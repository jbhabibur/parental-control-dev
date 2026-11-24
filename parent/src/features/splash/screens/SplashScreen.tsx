import React from 'react';
import { View, Text, ActivityIndicator, StatusBar } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../navigation/types';
import { useSplashAuth } from '../hooks/useSplashAuth.splash';
import { splashStyles as styles } from '../styles/splashStyles.splash';

type Props = NativeStackScreenProps<RootStackParamList, 'Splash'>;

export default function SplashScreen({ navigation }: Props) {
    useSplashAuth(navigation);

    return (
        <View style={styles.container}>
            <StatusBar barStyle="dark-content" />
            <View style={styles.logoBadge}>
                <Text style={styles.logoText}>PC</Text>
            </View>
            <Text style={styles.brandTitle}>Parental Control</Text>
            <Text style={styles.tagline}>Safeguard your kids, online and in real life</Text>
            <ActivityIndicator size="small" color="#2F6BFF" style={styles.loader} />
        </View>
    );
}