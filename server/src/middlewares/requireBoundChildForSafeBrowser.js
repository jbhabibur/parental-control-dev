import { prisma } from "../config/database.js";

export const SAFE_BROWSER_UNBOUND_MESSAGE = "install child and bind you parent";

export async function requireBoundChildForSafeBrowser(req, res, next) {
    try {
        // Allow parent dashboard requests that use parent Bearer token instead of child hardwareId
        const hasParentBearer = req.headers.authorization?.startsWith("Bearer ");
        const hardwareId = req.body?.hardwareId || req.query?.hardwareId || req.headers["x-hardware-id"];
        const childDeviceId = req.body?.childDeviceId || req.query?.childDeviceId;

        if (hasParentBearer && !hardwareId && !childDeviceId) {
            return next();
        }

        if (!hardwareId && !childDeviceId) {
            return res.status(403).json({
                allowed: false,
                code: "CHILD_NOT_BOUND",
                message: SAFE_BROWSER_UNBOUND_MESSAGE,
            });
        }

        const childDevice = await prisma.childDevice.findFirst({
            where: {
                ...(hardwareId ? { hardwareId: String(hardwareId) } : {}),
                ...(!hardwareId && childDeviceId ? { id: String(childDeviceId) } : {}),
            },
            select: {
                id: true,
                hardwareId: true,
                parentId: true,
                isActive: true,
                isBound: true,
            },
        });

        if (!childDevice || !childDevice.isBound || !childDevice.parentId) {
            return res.status(403).json({
                allowed: false,
                code: "CHILD_NOT_BOUND",
                message: SAFE_BROWSER_UNBOUND_MESSAGE,
            });
        }

        const registry = await prisma.deviceRegistry.findUnique({
            where: { hardwareId: childDevice.hardwareId },
            select: { role: true },
        });

        if (!registry || registry.role !== "CHILD") {
            return res.status(403).json({
                allowed: false,
                code: "INVALID_DEVICE_ROLE",
                message: SAFE_BROWSER_UNBOUND_MESSAGE,
            });
        }

        req.childDevice = childDevice;
        return next();
    } catch (error) {
        return res.status(500).json({
            allowed: false,
            code: "BINDING_CHECK_FAILED",
            message: SAFE_BROWSER_UNBOUND_MESSAGE,
        });
    }
}