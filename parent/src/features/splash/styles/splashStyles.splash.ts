import { StyleSheet } from 'react-native';

export const splashStyles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#FFFFFF',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
    },
    logoBadge: {
        width: 84,
        height: 84,
        borderRadius: 22,
        backgroundColor: '#EEF3FF',
        borderWidth: 2,
        borderColor: '#2F6BFF',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 18,
    },
    logoText: {
        fontSize: 28,
        fontWeight: '800',
        color: '#2F6BFF',
    },
    brandTitle: {
        fontSize: 24,
        fontWeight: '700',
        color: '#1E2430',
    },
    tagline: {
        marginTop: 6,
        fontSize: 13,
        color: '#6B7280',
        textAlign: 'center',
    },
    loader: {
        marginTop: 28,
    },
});