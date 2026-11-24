import React from 'react';
import { View, StyleSheet } from 'react-native';

export const SplashLogo: React.FC = () => {
    return (
        <View style={styles.logoWrapper}>
            {/* Shield + House geometric emblem matching splash design */}
            <View style={styles.shieldOuter}>
                <View style={styles.shieldCutout} />
                <View style={styles.houseInner}>
                    <View style={styles.houseDoorCutout} />
                </View>
                <View style={styles.accentBar} />
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    logoWrapper: {
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 24,
    },
    shieldOuter: {
        width: 112,
        height: 126,
        backgroundColor: '#3B6EF6',
        borderTopLeftRadius: 56,
        borderTopRightRadius: 56,
        borderBottomLeftRadius: 54,
        borderBottomRightRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    shieldCutout: {
        width: 86,
        height: 100,
        backgroundColor: '#FFFFFF',
        borderTopLeftRadius: 44,
        borderTopRightRadius: 44,
        borderBottomLeftRadius: 42,
        borderBottomRightRadius: 10,
        position: 'relative',
    },
    houseInner: {
        position: 'absolute',
        width: 56,
        height: 44,
        bottom: 24,
        left: 22,
        backgroundColor: '#F5B800',
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'flex-end',
    },
    houseDoorCutout: {
        width: 34,
        height: 24,
        backgroundColor: '#FFFFFF',
        borderRadius: 6,
        marginBottom: 8,
    },
    accentBar: {
        position: 'absolute',
        width: 22,
        height: 12,
        backgroundColor: '#F5B800',
        right: 4,
        bottom: 34,
        borderRadius: 3,
    },
});