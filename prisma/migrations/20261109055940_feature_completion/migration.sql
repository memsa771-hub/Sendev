-- AlterTable
ALTER TABLE "Chat" ADD COLUMN "assignedTo" TEXT;
ALTER TABLE "Chat" ADD COLUMN "data" TEXT;

-- AlterTable
ALTER TABLE "Checkout" ADD COLUMN "items" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "city" TEXT;
ALTER TABLE "Message" ADD COLUMN "locale" TEXT;

-- CreateTable
CREATE TABLE "BillingPlan" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "planName" TEXT,
    "subscriptionId" TEXT,
    "status" TEXT,
    "isDevStore" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AiWallet" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "used" INTEGER NOT NULL DEFAULT 0,
    "resetsAt" DATETIME NOT NULL,
    "apiKeyEnc" TEXT
);

-- CreateTable
CREATE TABLE "AiLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "tools" TEXT NOT NULL,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "fundedBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AiDigest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AdminUser" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "totpSecret" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "SettingsAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actor" TEXT,
    "key" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "DataExport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ConsentLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "customerId" TEXT,
    "event" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'whatsapp',
    "copyShown" TEXT,
    "sourceUrl" TEXT,
    "orderId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_ConsentLog" ("createdAt", "customerId", "event", "id", "orderId", "phone", "shop", "source") SELECT "createdAt", "customerId", "event", "id", "orderId", "phone", "shop", "source" FROM "ConsentLog";
DROP TABLE "ConsentLog";
ALTER TABLE "new_ConsentLog" RENAME TO "ConsentLog";
CREATE INDEX "ConsentLog_shop_phone_createdAt_idx" ON "ConsentLog"("shop", "phone", "createdAt");
CREATE TABLE "new_ShopSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "confirmEnabled" BOOLEAN NOT NULL DEFAULT true,
    "codVerify" BOOLEAN NOT NULL DEFAULT true,
    "cancelOnNo" BOOLEAN NOT NULL DEFAULT true,
    "cancelAfterHours" INTEGER NOT NULL DEFAULT 24,
    "retries" INTEGER NOT NULL DEFAULT 1,
    "retryWaitHours" INTEGER NOT NULL DEFAULT 6,
    "scheme" TEXT NOT NULL DEFAULT 'teal',
    "setupDone" TEXT NOT NULL DEFAULT '[]',
    "setupDismissed" BOOLEAN NOT NULL DEFAULT false,
    "cartStep1" BOOLEAN NOT NULL DEFAULT true,
    "cartStep2" BOOLEAN NOT NULL DEFAULT true,
    "cartStep3" BOOLEAN NOT NULL DEFAULT false,
    "cartDiscount2" INTEGER NOT NULL DEFAULT 10,
    "cartDiscount3" INTEGER NOT NULL DEFAULT 15,
    "ssTracking" BOOLEAN NOT NULL DEFAULT true,
    "ssReturns" BOOLEAN NOT NULL DEFAULT true,
    "ssAddress" BOOLEAN NOT NULL DEFAULT false,
    "language" TEXT NOT NULL DEFAULT 'en',
    "codOtpHighRisk" BOOLEAN NOT NULL DEFAULT false,
    "payLinkOffer" BOOLEAN NOT NULL DEFAULT false,
    "reviewEnabled" BOOLEAN NOT NULL DEFAULT false,
    "reviewDelayDays" INTEGER NOT NULL DEFAULT 3,
    "reviewUrl" TEXT,
    "crossSell" BOOLEAN NOT NULL DEFAULT false,
    "ssReorder" BOOLEAN NOT NULL DEFAULT true,
    "ownerPhone" TEXT,
    "planOverride" TEXT,
    "opsTags" TEXT NOT NULL DEFAULT '[]',
    "opsNotes" TEXT,
    "cartStep3Hours" INTEGER NOT NULL DEFAULT 48,
    "killConfirm" BOOLEAN NOT NULL DEFAULT false,
    "killCart" BOOLEAN NOT NULL DEFAULT false,
    "killCampaigns" BOOLEAN NOT NULL DEFAULT false,
    "killSelfService" BOOLEAN NOT NULL DEFAULT false,
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codVerify", "confirmEnabled", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "retries", "retryWaitHours", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReturns", "ssTracking", "suspended", "updatedAt") SELECT "cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codVerify", "confirmEnabled", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "retries", "retryWaitHours", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReturns", "ssTracking", "suspended", "updatedAt" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "AiLog_shop_createdAt_idx" ON "AiLog"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "AiDigest_shop_createdAt_idx" ON "AiDigest"("shop", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- CreateIndex
CREATE INDEX "SettingsAudit_shop_createdAt_idx" ON "SettingsAudit"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "DataExport_shop_createdAt_idx" ON "DataExport"("shop", "createdAt");
