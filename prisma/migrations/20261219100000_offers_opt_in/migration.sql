-- "Do you want offers on WhatsApp?" after a COD confirmation: a setting, and when each customer was asked.
ALTER TABLE "ShopSettings" ADD COLUMN "askOffers" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Chat" ADD COLUMN "offersAskedAt" TIMESTAMP(3);
