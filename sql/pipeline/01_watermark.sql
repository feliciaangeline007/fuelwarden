-- Event time is the sale's own timestamp (the simulated clock), not the Kafka
-- record time, so the hour-long session windows and 24-hour quotas follow it.
ALTER TABLE `fuel_transactions` MODIFY WATERMARK FOR `event_time` AS `event_time` - INTERVAL '1' MINUTE;
