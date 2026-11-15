-- AlterTable
ALTER TABLE "TemplateVersion" ADD COLUMN "shop" TEXT;

-- CreateTable
CREATE TABLE "ShopApiKey" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "keyHash" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "oldKeyHash" TEXT,
    "oldValidUntil" DATETIME,
    "webhookUrl" TEXT,
    "signingSecret" TEXT,
    "rotatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "field" TEXT,
    "op" TEXT,
    "value" TEXT,
    "action" TEXT NOT NULL,
    "template" TEXT,
    "tag" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "JobLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "job" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BillingPlan" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "planName" TEXT,
    "subscriptionId" TEXT,
    "status" TEXT,
    "isDevStore" BOOLEAN NOT NULL DEFAULT false,
    "country" TEXT,
    "city" TEXT,
    "quality" TEXT,
    "installedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_BillingPlan" ("isDevStore", "planName", "shop", "status", "subscriptionId", "updatedAt") SELECT "isDevStore", "planName", "shop", "status", "subscriptionId", "updatedAt" FROM "BillingPlan";
DROP TABLE "BillingPlan";
ALTER TABLE "new_BillingPlan" RENAME TO "BillingPlan";
CREATE TABLE "new_Campaign" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "segmentName" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "hasName" BOOLEAN NOT NULL DEFAULT false,
    "sendAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "revenue" REAL NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Campaign" ("createdAt", "error", "hasName", "id", "language", "name", "recipients", "segmentId", "segmentName", "sendAt", "shop", "status", "templateName") SELECT "createdAt", "error", "hasName", "id", "language", "name", "recipients", "segmentId", "segmentName", "sendAt", "shop", "status", "templateName" FROM "Campaign";
DROP TABLE "Campaign";
ALTER TABLE "new_Campaign" RENAME TO "Campaign";
CREATE INDEX "Campaign_status_sendAt_idx" ON "Campaign"("status", "sendAt");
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
    "killAi" BOOLEAN NOT NULL DEFAULT false,
    "messageStyle" TEXT NOT NULL DEFAULT 'friendly',
    "deliveryPriority" TEXT NOT NULL DEFAULT 'normal',
    "ruleVip" BOOLEAN NOT NULL DEFAULT false,
    "vipAmount" REAL NOT NULL DEFAULT 150,
    "ruleCourierDelay" BOOLEAN NOT NULL DEFAULT false,
    "uiLocale" TEXT NOT NULL DEFAULT 'en',
    "displayCurrency" TEXT NOT NULL DEFAULT '',
    "flowIds" TEXT NOT NULL DEFAULT '{}',
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codOtpHighRisk", "codVerify", "confirmEnabled", "crossSell", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "opsNotes", "opsTags", "ownerPhone", "payLinkOffer", "planOverride", "retries", "retryWaitHours", "reviewDelayDays", "reviewEnabled", "reviewUrl", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReorder", "ssReturns", "ssTracking", "suspended", "updatedAt") SELECT "cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codOtpHighRisk", "codVerify", "confirmEnabled", "crossSell", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "opsNotes", "opsTags", "ownerPhone", "payLinkOffer", "planOverride", "retries", "retryWaitHours", "reviewDelayDays", "reviewEnabled", "reviewUrl", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReorder", "ssReturns", "ssTracking", "suspended", "updatedAt" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "AutomationRule_shop_idx" ON "AutomationRule"("shop");

-- CreateIndex
CREATE INDEX "JobLog_job_createdAt_idx" ON "JobLog"("job", "createdAt");
