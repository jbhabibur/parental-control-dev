import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Ensures a physical device is strictly locked to a single role (PARENT or CHILD).
 * Throws an error if the device is already registered under the opposite role.
 */
export const verifyAndLockDeviceRole = async ({ hardwareId, requiredRole, deviceModel }) => {
    if (!hardwareId) {
        throw { statusCode: 400, message: 'Device hardware ID is required.' };
    }

    const existingRecord = await prisma.deviceRegistry.findUnique({
        where: { hardwareId },
    });

    // If device is already registered under a different role, block it
    if (existingRecord && existingRecord.role !== requiredRole) {
        const conflictMessage =
            existingRecord.role === 'CHILD'
                ? 'This device is already registered as a Child device. Parent app cannot be used on this device.'
                : 'This device is already registered as a Parent device. Child app cannot be installed/linked here.';

        throw { statusCode: 403, message: conflictMessage };
    }

    // Register device as requiredRole if it's a new device
    if (!existingRecord) {
        await prisma.deviceRegistry.create({
            data: {
                hardwareId,
                role: requiredRole,
                deviceModel: deviceModel || null,
            },
        });
    }
};