-- Step 1 · Detect, per sale. Cheap, noisy red-flag rules on every QR-code purchase,
-- using the registry fields the pump attached to the record (no lookup join).
CREATE VIEW flagged_sales AS
SELECT tx_id, qr_id, owner_id, owner_name, station_id, station_town, operator_id,
       volume_l, day_volume_l, event_time, flags
FROM (
  SELECT tx_id, qr_id, owner_id, owner_name, station_id, station_town, operator_id,
         volume_l, day_volume_l, event_time,
         CONCAT_WS(',',
           CASE WHEN day_volume_l > daily_limit_l THEN 'QUOTA_BREACH' END,
           CASE WHEN NOT jerrycan AND tank_l > 0 AND volume_l > tank_l * 1.05 THEN 'TANK_OVERFILL' END,
           CASE WHEN NOT jerrycan AND plate_read <> registered_plate THEN 'PLATE_MISMATCH' END,
           CASE WHEN jerrycan THEN 'JERRYCAN' END
         ) AS flags
  FROM (
    SELECT tx_id, qr_id, owner_id, owner_name, station_id, station_town, operator_id,
           registered_plate, plate_read, tank_l, daily_limit_l, volume_l, jerrycan, event_time,
           SUM(volume_l) OVER (
             PARTITION BY qr_id ORDER BY event_time
             RANGE BETWEEN INTERVAL '1' DAY PRECEDING AND CURRENT ROW
           ) AS day_volume_l
    FROM `fuel_transactions`
  )
)
WHERE flags <> '';
