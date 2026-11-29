-- Optional public links shown in the booking page header (menu / price list, website, Instagram).
ALTER TABLE "Restaurant" ADD COLUMN "menuUrl" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "websiteUrl" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "instagram" TEXT;
