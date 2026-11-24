export function isStrongPassword(password: string): boolean {
    if (password.length < 8) {
        return false;
    }
    let typesCount = 0;
    if (/[A-Za-z]/.test(password)) {
        typesCount += 1;
    }
    if (/\d/.test(password)) {
        typesCount += 1;
    }
    if (/[^A-Za-z0-9]/.test(password)) {
        typesCount += 1;
    }
    return typesCount >= 2;
}