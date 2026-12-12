import { prisma } from "../config/database.js";

/**
 * Ensures a physical device is strictly locked to a single role (PARENT or CHILD).
 * Throws an error if the device is already registered under the opposite role.
 */
export const verifyAndLockDeviceRole = async ({ hardwareId, requiredRole, deviceModel }) => {
    if (!hardwareId) {
        throw { statusCode: 400, message: "Device hardware ID is required." };
    }

    const existingRecord = await prisma.deviceRegistry.findUnique({
        where: { hardwareId },
    });

    // Block if the device is already locked under the opposite role
    if (existingRecord && existingRecord.role !== requiredRole) {
        const conflictMessage =
            existingRecord.role === "CHILD"
                ? "This device is already registered as a Child device. Parent app cannot be used on this device."
                : "This device is already registered as a Parent device. Child app cannot be installed/linked here.";

        throw { statusCode: 403, message: conflictMessage };
    }

    if (existingRecord) {
        return;
    }

    try {
        await prisma.deviceRegistry.create({
            data: {
                hardwareId,
                role: requiredRole,
                deviceModel: deviceModel || null,
            },
        });
    } catch (error) {
        if (error?.code !== "P2002") {
            throw error;
        }

        const concurrentRecord = await prisma.deviceRegistry.findUnique({
            where: { hardwareId },
        });
        if (!concurrentRecord || concurrentRecord.role !== requiredRole) {
            const conflictMessage =
                concurrentRecord?.role === "CHILD"
                    ? "This device is already registered as a Child device. Parent app cannot be used on this device."
                    : "This device is already registered as a Parent device. Child app cannot be installed/linked here.";
            throw { statusCode: 403, message: conflictMessage };
        }
    }
};