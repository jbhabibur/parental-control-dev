import { StyleSheet } from 'react-native';

export const signUpStyles = StyleSheet.create({
    safeArea: {
        flex: 1,
        backgroundColor: '#FFFFFF',
    },
    container: {
        flexGrow: 1,
        paddingHorizontal: 22,
        paddingTop: 12,
        paddingBottom: 24,
    },
    backBtn: {
        alignSelf: 'flex-start',
        paddingVertical: 6,
        paddingRight: 12,
    },
    backArrow: {
        fontSize: 24,
        color: '#111827',
    },
    heading: {
        fontSize: 24,
        fontWeight: '700',
        color: '#111827',
        marginTop: 8,
    },
    switchRow: {
        flexDirection: 'row',
        marginTop: 8,
        marginBottom: 20,
    },
    mutedText: {
        fontSize: 13,
        color: '#6B7280',
    },
    link: {
        fontSize: 13,
        fontWeight: '600',
        color: '#2F6BFF',
    },
    label: {
        fontSize: 14,
        fontWeight: '600',
        color: '#1F2937',
        marginBottom: 8,
        marginTop: 10,
    },
    input: {
        height: 48,
        borderRadius: 10,
        backgroundColor: '#F3F4F6',
        paddingHorizontal: 14,
        fontSize: 14,
        color: '#111827',
    },
    hintText: {
        fontSize: 12,
        color: '#6B7280',
        marginTop: 8,
        lineHeight: 17,
    },
    primaryBtn: {
        height: 48,
        borderRadius: 24,
        backgroundColor: '#2F6BFF',
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 24,
    },
    disabledBtn: {
        opacity: 0.6,
    },
    primaryBtnText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '700',
    },
    googlePill: {
        height: 48,
        borderRadius: 24,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        backgroundColor: '#FFFFFF',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        marginTop: 28,
    },
    googleG: {
        fontSize: 17,
        fontWeight: '800',
        color: '#EA4335',
    },
    googleText: {
        fontSize: 15,
        fontWeight: '600',
        color: '#111827',
    },
    legalText: {
        fontSize: 11,
        color: '#9CA3AF',
        textAlign: 'center',
        marginTop: 14,
        lineHeight: 16,
    },
    underline: {
        textDecorationLine: 'underline',
        color: '#6B7280',
    },
});