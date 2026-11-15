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
    "ssTracking" BOOLEAN NOT NULL DEFAULT true,
    "ssReturns" BOOLEAN NOT NULL DEFAULT true,
    "ssAddress" BOOLEAN NOT NULL DEFAULT false,
    "language" TEXT NOT NULL DEFAULT 'en',
    "codOtpHighRisk" BOOLEAN NOT NULL DEFAULT false,
    "payLinkOffer" BOOLEAN NOT NULL DEFAULT false,
    "reviewEnabled" BOOLEAN NOT NULL DEFAULT true,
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
    "ruleCourierDelay" BOOLEAN NOT NULL DEFAULT true,
    "uiLocale" TEXT NOT NULL DEFAULT 'en',
    "displayCurrency" TEXT NOT NULL DEFAULT '',
    "flowIds" TEXT NOT NULL DEFAULT '{}',
    "excludeTestOrders" BOOLEAN NOT NULL DEFAULT true,
    "excludeCancelled" BOOLEAN NOT NULL DEFAULT true,
    "salesMeasure" TEXT NOT NULL DEFAULT 'total',
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codOtpHighRisk", "codVerify", "confirmEnabled", "crossSell", "deliveryPriority", "displayCurrency", "excludeCancelled", "excludeTestOrders", "flowIds", "killAi", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "messageStyle", "opsNotes", "opsTags", "ownerPhone", "payLinkOffer", "planOverride", "retries", "retryWaitHours", "reviewDelayDays", "reviewEnabled", "reviewUrl", "ruleCourierDelay", "ruleVip", "salesMeasure", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReorder", "ssReturns", "ssTracking", "suspended", "uiLocale", "updatedAt", "vipAmount") SELECT "cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codOtpHighRisk", "codVerify", "confirmEnabled", "crossSell", "deliveryPriority", "displayCurrency", "excludeCancelled", "excludeTestOrders", "flowIds", "killAi", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "messageStyle", "opsNotes", "opsTags", "ownerPhone", "payLinkOffer", "planOverride", "retries", "retryWaitHours", "reviewDelayDays", "reviewEnabled", "reviewUrl", "ruleCourierDelay", "ruleVip", "salesMeasure", "scheme", "setupDismissed", "setupDone", "shop", "ssAddress", "ssReorder", "ssReturns", "ssTracking", "suspended", "uiLocale", "updatedAt", "vipAmount" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
