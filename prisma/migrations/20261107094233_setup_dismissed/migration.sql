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
    "cartStep3" BOOLEAN NOT NULL DEFAULT false,
    "cartDiscount2" INTEGER NOT NULL DEFAULT 10,
    "cartDiscount3" INTEGER NOT NULL DEFAULT 15,
    "ssTracking" BOOLEAN NOT NULL DEFAULT true,
    "ssReturns" BOOLEAN NOT NULL DEFAULT true,
    "ssAddress" BOOLEAN NOT NULL DEFAULT false,
    "language" TEXT NOT NULL DEFAULT 'en',
    "cartStep3Hours" INTEGER NOT NULL DEFAULT 48,
    "killConfirm" BOOLEAN NOT NULL DEFAULT false,
    "killCart" BOOLEAN NOT NULL DEFAULT false,
    "killCampaigns" BOOLEAN NOT NULL DEFAULT false,
    "killSelfService" BOOLEAN NOT NULL DEFAULT false,
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codVerify", "confirmEnabled", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "retries", "retryWaitHours", "scheme", "setupDone", "shop", "ssAddress", "ssReturns", "ssTracking", "suspended", "updatedAt") SELECT "cancelAfterHours", "cancelOnNo", "cartDiscount2", "cartDiscount3", "cartStep1", "cartStep2", "cartStep3", "cartStep3Hours", "codVerify", "confirmEnabled", "killCampaigns", "killCart", "killConfirm", "killSelfService", "language", "retries", "retryWaitHours", "scheme", "setupDone", "shop", "ssAddress", "ssReturns", "ssTracking", "suspended", "updatedAt" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
