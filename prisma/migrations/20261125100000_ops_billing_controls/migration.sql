-- CreateTable
CREATE TABLE "Coupon" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "percent" INTEGER NOT NULL,
    "plans" TEXT NOT NULL DEFAULT '[]',
    "maxUses" INTEGER,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" DATETIME,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PlanQuote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "basePrice" REAL NOT NULL,
    "amount" REAL NOT NULL,
    "source" TEXT,
    "coupon" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "BillingEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "plan" TEXT,
    "amount" REAL,
    "detail" TEXT,
    "actor" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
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
    "cartStep3" BOOLEAN NOT NULL DEFAULT true,
    "cartDiscount2" INTEGER NOT NULL DEFAULT 10,
    "cartDiscount3" INTEGER NOT NULL DEFAULT 15,
    "cartDiscounts" BOOLEAN NOT NULL DEFAULT false,
    "cartStep1Hours" INTEGER,
    "cartStep2Hours" INTEGER,
    "ssReturns" BOOLEAN NOT NULL DEFAULT true,
    "ssAddress" BOOLEAN NOT NULL DEFAULT false,
    "language" TEXT NOT NULL DEFAULT 'en',
    "codOtpHighRisk" BOOLEAN NOT NULL DEFAULT false,
    "payLinkOffer" BOOLEAN NOT NULL DEFAULT false,
    "reviewEnabled" BOOLEAN NOT NULL DEFAULT true,
    "reviewDelayDays" INTEGER NOT NULL DEFAULT 5,
    "reviewUrl" TEXT,
    "crossSell" BOOLEAN NOT NULL DEFAULT false,
    "ssReorder" BOOLEAN NOT NULL DEFAULT true,
    "ownerPhone" TEXT,
    "planOverride" TEXT,
    "opsTags" TEXT NOT NULL DEFAULT '[]',
    "opsNotes" TEXT,
    "msgLimitOverride" INTEGER,
    "bonusMessages" INTEGER NOT NULL DEFAULT 0,
    "bonusPeriodStart" DATETIME,
    "seatsOverride" INTEGER,
    "featureGrants" TEXT NOT NULL DEFAULT '[]',
    "discountPct" INTEGER,
    "discountUntil" DATETIME,
    "discountNote" TEXT,
    "aiFreeQuestions" INTEGER,
    "coupon" TEXT,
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
    "flowIds" TEXT NOT NULL DEFAULT '{}',
    "excludeTestOrders" BOOLEAN NOT NULL DEFAULT true,
    "excludeCancelled" BOOLEAN NOT NULL DEFAULT true,
    "salesMeasure" TEXT NOT NULL DEFAULT 'total',
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartDiscounts", "cartStep1", "cartStep1Hours", "cartStep2", "cartStep2Hours", "cartStep3", "cartStep3Hours", "codOtpHighRisk", "codVerify", "confirmEnabled", "crossSell", "deliveryPriority", "excludeCancelled", "excludeTestOrders", "flowIds", "killAi", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "messageStyle", "opsNotes", "opsTags", "ownerPhone", "payLinkOffer", "planOverride", "retries", "retryWaitHours", "reviewDelayDays", "reviewEnabled", "reviewUrl", "ruleVip", "salesMeasure", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReorder", "ssReturns", "suspended", "updatedAt", "vipAmount") SELECT "cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartDiscounts", "cartStep1", "cartStep1Hours", "cartStep2", "cartStep2Hours", "cartStep3", "cartStep3Hours", "codOtpHighRisk", "codVerify", "confirmEnabled", "crossSell", "deliveryPriority", "excludeCancelled", "excludeTestOrders", "flowIds", "killAi", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "messageStyle", "opsNotes", "opsTags", "ownerPhone", "payLinkOffer", "planOverride", "retries", "retryWaitHours", "reviewDelayDays", "reviewEnabled", "reviewUrl", "ruleVip", "salesMeasure", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReorder", "ssReturns", "suspended", "updatedAt", "vipAmount" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "PlanQuote_shop_plan_createdAt_idx" ON "PlanQuote"("shop", "plan", "createdAt");

-- CreateIndex
CREATE INDEX "BillingEvent_shop_createdAt_idx" ON "BillingEvent"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "BillingEvent_createdAt_idx" ON "BillingEvent"("createdAt");

