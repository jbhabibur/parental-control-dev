import { StyleSheet } from 'react-native';

export const styles = StyleSheet.create({
    safeArea: {
        flex: 1,
        backgroundColor: '#F7F9FC',
    },
    container: {
        flex: 1,
        paddingHorizontal: 22,
        paddingTop: 28,
    },
    statusPill: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: '#E6F7EE',
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 20,
        marginBottom: 16,
    },
    statusDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#24B463',
    },
    statusText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#1E8E4E',
    },
    heading: {
        fontSize: 25,
        fontWeight: '700',
        color: '#222428',
        marginBottom: 6,
    },
    subText: {
        fontSize: 14.5,
        color: '#6E737B',
        marginBottom: 24,
    },
    card: {
        backgroundColor: '#FFFFFF',
        borderRadius: 18,
        padding: 20,
        gap: 6,
        marginBottom: 24,
    },
    cardLabel: {
        fontSize: 12.5,
        color: '#8E939B',
        marginTop: 8,
    },
    cardValue: {
        fontSize: 16,
        fontWeight: '600',
        color: '#222428',
    },
    secondaryButton: {
        height: 48,
        borderRadius: 24,
        backgroundColor: '#4675F5',
        alignItems: 'center',
        justifyContent: 'center',
    },
    secondaryButtonText: {
        color: '#FFFFFF',
        fontSize: 15.5,
        fontWeight: '600',
    },
});