-- AlterTable
ALTER TABLE "Message" ADD COLUMN "billable" BOOLEAN;
ALTER TABLE "Message" ADD COLUMN "deliveredAt" DATETIME;
ALTER TABLE "Message" ADD COLUMN "pricingCategory" TEXT;
ALTER TABLE "Message" ADD COLUMN "pricingType" TEXT;
ALTER TABLE "Message" ADD COLUMN "readAt" DATETIME;

