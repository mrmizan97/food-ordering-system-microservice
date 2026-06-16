-- Block D — extends the OrderStatus enum with READY_FOR_PICKUP, the state
-- between PREPARING and OUT_FOR_DELIVERY where the restaurant has finished
-- cooking but the driver hasn't yet arrived to pick the order up.
--
-- Postgres only allows ALTER TYPE ... ADD VALUE outside a transaction, so
-- this migration runs as a single statement. There is no data-migration
-- step: no existing row could legally have READY_FOR_PICKUP today, so the
-- enum addition is backwards-compatible.
ALTER TYPE "OrderStatus" ADD VALUE 'READY_FOR_PICKUP' AFTER 'PREPARING';
