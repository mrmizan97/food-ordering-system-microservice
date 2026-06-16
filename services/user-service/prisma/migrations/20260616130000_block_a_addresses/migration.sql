-- Block A — customer profile + saved addresses.
-- A user owns many delivery addresses; order-service stores only the addressId
-- when placing an order. ON DELETE CASCADE so deleting a user takes their
-- addresses with them (no orphans).
CREATE TABLE "Address" (
  "id"         SERIAL          PRIMARY KEY,
  "userId"     INTEGER         NOT NULL,
  "label"      TEXT            NOT NULL,
  "line1"      TEXT            NOT NULL,
  "line2"      TEXT,
  "city"       TEXT            NOT NULL,
  "postalCode" TEXT,
  "lat"        DOUBLE PRECISION,
  "lng"        DOUBLE PRECISION,
  "isDefault"  BOOLEAN         NOT NULL DEFAULT FALSE,
  "createdAt"  TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3)    NOT NULL,
  CONSTRAINT "Address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "Address_userId_idx" ON "Address"("userId");
