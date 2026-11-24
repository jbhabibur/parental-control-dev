import React from 'react';
import { View, TouchableOpacity, StyleSheet, Alert } from 'react-native';

interface TopMenuHeaderProps {
    onMenuPress?: () => void;
}

export const TopMenuHeader: React.FC<TopMenuHeaderProps> = ({ onMenuPress }) => {
    const handlePress = () => {
        if (onMenuPress) {
            onMenuPress();
            return;
        }
        Alert.alert('AirDroid Kids', 'Need help setting up your child device?');
    };

    return (
        <View style={styles.header}>
            <TouchableOpacity
                onPress={handlePress}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                style={styles.dotsButton}>
                <View style={styles.dot} />
                <View style={styles.dot} />
                <View style={styles.dot} />
            </TouchableOpacity>
        </View>
    );
};

const styles = StyleSheet.create({
    header: {
        width: '100%',
        paddingHorizontal: 22,
        paddingTop: 14,
        paddingBottom: 6,
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
    },
    dotsButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingVertical: 6,
    },
    dot: {
        width: 4.5,
        height: 4.5,
        borderRadius: 2.25,
        backgroundColor: '#2B2D31',
    },
});