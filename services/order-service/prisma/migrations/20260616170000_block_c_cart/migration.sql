-- Block C — server-side cart.
-- One active Cart per customer (convertedAt IS NULL = active). On checkout, the
-- conversion step stamps convertedAt and creates the Order in the same tx, so
-- a process crash mid-checkout leaves the cart re-checkoutable on retry rather
-- than half-converted.
CREATE TABLE "Cart" (
  "id"           SERIAL          PRIMARY KEY,
  "customerId"   INTEGER         NOT NULL,
  "restaurantId" INTEGER         NOT NULL,
  "convertedAt"  TIMESTAMP(3),
  "createdAt"    TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3)    NOT NULL
);

CREATE INDEX "Cart_customerId_convertedAt_idx" ON "Cart"("customerId", "convertedAt");

CREATE TABLE "CartItem" (
  "id"         SERIAL          PRIMARY KEY,
  "cartId"     INTEGER         NOT NULL,
  "menuItemId" INTEGER         NOT NULL,
  "quantity"   INTEGER         NOT NULL,
  "createdAt"  TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3)    NOT NULL,
  CONSTRAINT "CartItem_cartId_fkey"
    FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CartItem_cartId_menuItemId_key" ON "CartItem"("cartId", "menuItemId");
CREATE INDEX "CartItem_cartId_idx" ON "CartItem"("cartId");
