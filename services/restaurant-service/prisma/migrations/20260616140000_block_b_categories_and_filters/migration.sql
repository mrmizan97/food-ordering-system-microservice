-- Block B — restaurant categories + browse filters.
--
-- 1) Restaurant grows `cuisine` (nullable free-text) and `rating` (Float with a
--    0 default; populated by Block G's rating-submission flow).
-- 2) MenuItem grows `categoryId` (nullable — pre-block items belong to no category).
-- 3) New `MenuItemCategory` table owned by a restaurant; (restaurantId, name)
--    is unique so two "Starters" rows can't exist for the same restaurant.
--
-- All additions are backwards-compatible (nullables + defaults) so a `prisma
-- migrate deploy` against an existing prod DB doesn't need a data backfill.

ALTER TABLE "Restaurant" ADD COLUMN "cuisine" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "rating" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE INDEX "Restaurant_cuisine_idx" ON "Restaurant"("cuisine");
CREATE INDEX "Restaurant_isOpen_idx"  ON "Restaurant"("isOpen");

CREATE TABLE "MenuItemCategory" (
  "id"           SERIAL       PRIMARY KEY,
  "restaurantId" INTEGER      NOT NULL,
  "name"         TEXT         NOT NULL,
  "sortOrder"    INTEGER      NOT NULL DEFAULT 0,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MenuItemCategory_restaurantId_fkey"
    FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "MenuItemCategory_restaurantId_name_key" ON "MenuItemCategory"("restaurantId", "name");
CREATE INDEX "MenuItemCategory_restaurantId_idx" ON "MenuItemCategory"("restaurantId");

ALTER TABLE "MenuItem" ADD COLUMN "categoryId" INTEGER;
ALTER TABLE "MenuItem"
  ADD CONSTRAINT "MenuItem_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "MenuItemCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "MenuItem_categoryId_idx" ON "MenuItem"("categoryId");
