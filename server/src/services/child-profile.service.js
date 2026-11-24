import { prisma } from "../config/database.js";

import { uploadAvatarImage, deleteAvatarImage } from "./avatar.service.js";

// ========================================
// Get Child Profile
// ========================================
export const getChildProfile = async (childId) => {
  return prisma.user.findFirst({
    where: {
      id: childId,
      role: "CHILD",
      status: "ACTIVE",
    },
    select: {
      id: true,
      name: true,
      avatar: true,
      birthYear: true,
      birthMonth: true,
      role: true,
      status: true,
    },
  });
};

// ========================================
// Validate Profile Data
// ========================================
const validateProfileData = (data) => {
  if (data.name !== undefined) {
    if (
      typeof data.name !== "string" ||
      !data.name.trim() ||
      data.name.trim().length > 100
    ) {
      throw new Error("Child name must be between 1 and 100 characters");
    }
  }

  if (data.birthYear !== undefined) {
    const year = Number(data.birthYear);

    if (
      !Number.isInteger(year) ||
      year < 1900 ||
      year > new Date().getFullYear()
    ) {
      throw new Error("Invalid birth year");
    }
  }

  const validMonths = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  if (data.birthMonth !== undefined && !validMonths.includes(data.birthMonth)) {
    throw new Error("Invalid birth month");
  }

  if (
    data.avatar !== undefined &&
    data.avatar !== null &&
    typeof data.avatar !== "string"
  ) {
    throw new Error("Invalid avatar");
  }
};

// ========================================
// Save Child Profile
// ========================================
const saveChildProfile = async (childId, data, file = null) => {
  validateProfileData(data);

  const existingChild = await prisma.user.findFirst({
    where: {
      id: childId,
      role: "CHILD",
      status: "ACTIVE",
    },
    select: {
      id: true,
      avatarPublicId: true,
    },
  });

  if (!existingChild) {
    throw new Error("Child profile not found");
  }

  let avatar = data.avatar;
  let avatarPublicId = existingChild.avatarPublicId;
  let uploadedImage = null;

  if (file) {
    uploadedImage = await uploadAvatarImage(file.buffer);
    avatar = uploadedImage.url;
    avatarPublicId = uploadedImage.publicId;
  } else if (data.avatar !== undefined) {
    // Emoji or another avatar value replaces the uploaded image.
    avatarPublicId = null;
  }

  try {
    const updatedChild = await prisma.user.update({
      where: {
        id: childId,
      },
      data: {
        ...(data.name !== undefined && {
          name: data.name.trim(),
        }),
        ...(avatar !== undefined && {
          avatar,
        }),
        ...(data.birthYear !== undefined && {
          birthYear: Number(data.birthYear),
        }),
        ...(data.birthMonth !== undefined && {
          birthMonth: data.birthMonth,
        }),
        ...((file || data.avatar !== undefined) && {
          avatarPublicId,
        }),
      },
      select: {
        id: true,
        name: true,
        avatar: true,
        birthYear: true,
        birthMonth: true,
      },
    });

    if (
      existingChild.avatarPublicId &&
      existingChild.avatarPublicId !== avatarPublicId
    ) {
      deleteAvatarImage(existingChild.avatarPublicId).catch(console.error);
    }

    return updatedChild;
  } catch (error) {
    if (uploadedImage?.publicId) {
      deleteAvatarImage(uploadedImage.publicId).catch(console.error);
    }

    throw error;
  }
};

// ========================================
// Update Own Profile (CHILD)
// ========================================
export const updateChildProfile = async (childId, data, file = null) => {
  return saveChildProfile(childId, data, file);
};

// ========================================
// Update Child Profile (PARENT)
// ========================================
export const updateParentChildProfile = async (
  parentId,
  childId,
  data,
  file = null,
) => {
  const child = await prisma.user.findFirst({
    where: {
      id: childId,
      parentId,
      role: "CHILD",
      status: "ACTIVE",
    },
    select: {
      id: true,
    },
  });

  if (!child) {
    throw new Error("Child not found or access denied");
  }

  return saveChildProfile(childId, data, file);
};
