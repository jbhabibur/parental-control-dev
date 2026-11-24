import AsyncStorage from '@react-native-async-storage/async-storage';

const AUTH_TOKEN_KEY = '@parent_auth_token';
const AUTH_USER_KEY = '@parent_auth_user';

export interface AuthUser {
    email: string;
    provider: 'email' | 'google';
}

export async function saveAuthSession(token: string, user: AuthUser): Promise<void> {
    await Promise.all([
        AsyncStorage.setItem(AUTH_TOKEN_KEY, token),
        AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(user)),
    ]);
}

export async function getAuthSession(): Promise<{
    isLoggedIn: boolean;
    token: string | null;
    user: AuthUser | null;
}> {
    const [token, rawUser] = await Promise.all([
        AsyncStorage.getItem(AUTH_TOKEN_KEY),
        AsyncStorage.getItem(AUTH_USER_KEY),
    ]);

    let user: AuthUser | null = null;
    if (rawUser) {
        try {
            user = JSON.parse(rawUser) as AuthUser;
        } catch {
            user = null;
        }
    }

    return {
        isLoggedIn: Boolean(token),
        token,
        user,
    };
}

export async function clearAuthSession(): Promise<void> {
    await Promise.all([
        AsyncStorage.removeItem(AUTH_TOKEN_KEY),
        AsyncStorage.removeItem(AUTH_USER_KEY),
    ]);
}