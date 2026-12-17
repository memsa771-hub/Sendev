-- AlterTable
ALTER TABLE "WabaConnection" ADD COLUMN     "appSecret" TEXT;

-- AlterTable
ALTER TABLE "ShopSettings" ADD COLUMN     "thankYouReply" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "sharedOff" SET DEFAULT true;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "actionTries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "firstSentAt" TIMESTAMP(3),
ADD COLUMN     "pendingAction" TEXT;

-- AlterTable
ALTER TABLE "ConsentLog" ADD COLUMN     "orderName" TEXT;

-- AlterTable
ALTER TABLE "AutomationRule" ADD COLUMN     "lastRunAt" TIMESTAMP(3),
ADD COLUMN     "tagged" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Message_shop_toPhone_createdAt_idx" ON "Message"("shop", "toPhone", "createdAt");


-- The COD deadline now counts from the first send. Messages already sent keep the deadline they had.
UPDATE "Message" SET "firstSentAt" = CASE WHEN "remindersSent" = 0 THEN "sentAt" ELSE "createdAt" END WHERE "sentAt" IS NOT NULL;

-- "High" delivery mode only moved verification codes forward, and those were removed in 1.2.0.
UPDATE "ShopSettings" SET "deliveryPriority" = 'normal' WHERE "deliveryPriority" = 'high';

-- Offer sign-ups show the order number merchants know (#1001) instead of Shopify's internal id.
UPDATE "ConsentLog" c SET "orderName" = m."orderName" FROM "Message" m WHERE c."orderId" IS NOT NULL AND m."shop" = c."shop" AND m."orderId" = c."orderId" AND m."orderName" IS NOT NULL;
