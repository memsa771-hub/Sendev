-- Meta error code of the last failure (account-level codes pause sending)
ALTER TABLE "Message" ADD COLUMN "lastErrorCode" INTEGER;
