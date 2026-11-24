-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "consentAccepted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "consentTimestamp" TIMESTAMPTZ(6);
