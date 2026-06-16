-- Block I — customer-visible notifications.
-- customerId: cross-service ref to user-service.User.id; nullable because
-- some events (order.confirmed) target a restaurant, not a customer.
-- readAt: null = unread; the read API sorts unread first.
ALTER TABLE "Notification" ADD COLUMN "customerId" INTEGER;
ALTER TABLE "Notification" ADD COLUMN "readAt" TIMESTAMP(3);

CREATE INDEX "Notification_customerId_readAt_idx"    ON "Notification"("customerId", "readAt");
CREATE INDEX "Notification_customerId_createdAt_idx" ON "Notification"("customerId", "createdAt");
