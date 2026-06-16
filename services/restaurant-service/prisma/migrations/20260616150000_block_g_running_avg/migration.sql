-- Block G — running-average columns on Restaurant.
-- The order.rated consumer adds restaurantRating to ratingSum, increments
-- ratingCount, and writes rating = sum / count back, so the denormalised
-- Restaurant.rating column stays correct without ever joining the order DB.
ALTER TABLE "Restaurant" ADD COLUMN "ratingSum" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Restaurant" ADD COLUMN "ratingCount" INTEGER NOT NULL DEFAULT 0;

-- Idempotent consumer ledger — same shape as in the other services.
CREATE TABLE "ProcessedEvent" (
  "eventId"     TEXT         PRIMARY KEY,
  "type"        TEXT         NOT NULL,
  "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
