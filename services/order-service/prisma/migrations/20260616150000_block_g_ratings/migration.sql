-- Block G — customer ratings on orders.
-- One row per order (orderId UNIQUE); 1..5 enforced at the service layer.
-- driverId is nullable because the delivery-service that owns drivers does not
-- exist yet (it lands as block E); drivers can be backfilled later via a patch
-- since the rating row itself already records the orderId.
CREATE TABLE "Rating" (
  "id"               SERIAL          PRIMARY KEY,
  "orderId"          INTEGER         NOT NULL UNIQUE,
  "customerId"       INTEGER         NOT NULL,
  "restaurantId"     INTEGER         NOT NULL,
  "driverId"         INTEGER,
  "restaurantRating" INTEGER         NOT NULL,
  "driverRating"     INTEGER,
  "comment"          TEXT,
  "createdAt"        TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Rating_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "Rating_restaurantId_idx" ON "Rating"("restaurantId");
CREATE INDEX "Rating_driverId_idx"     ON "Rating"("driverId");
