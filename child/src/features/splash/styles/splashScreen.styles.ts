import { StyleSheet } from 'react-native';

export const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#FFFFFF',
        alignItems: 'center',
        justifyContent: 'center',
    },
    bottomTextBox: {
        position: 'absolute',
        bottom: 64,
        alignItems: 'center',
        paddingHorizontal: 24,
    },
    brandTitle: {
        fontSize: 28,
        fontWeight: '500',
        color: '#373A40',
        letterSpacing: 0.3,
        marginBottom: 8,
    },
    subtitle: {
        fontSize: 13,
        color: '#6E737B',
        textAlign: 'center',
    },
});