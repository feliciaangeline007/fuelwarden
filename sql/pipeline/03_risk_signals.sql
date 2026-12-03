-- Step 1 · Detect, per owner. Flagged sales are grouped per owner in a session
-- window that closes after an hour with no new flag. Several QR codes of one
-- owner in one session raises MULTI_QR_OWNER. Each closed window is one risk
-- signal; `summary` is the plain-language prompt for the investigating agent.
CREATE TABLE risk_signals AS
SELECT
  CONCAT('SIG-', owner_id, '-', DATE_FORMAT(window_start, 'yyyyMMddHHmm')) AS signal_id,
  owner_id,
  MAX(owner_name) AS owner_name,
  window_start,
  window_end,
  COUNT(*) AS flagged_sales,
  COUNT(DISTINCT qr_id) AS qr_count,
  ROUND(SUM(volume_l), 1) AS total_volume_l,
  LISTAGG(DISTINCT qr_id) AS qr_ids,
  LISTAGG(DISTINCT station_id) AS station_ids,
  CONCAT_WS(',',
    CASE WHEN MAX(CASE WHEN flags LIKE '%QUOTA_BREACH%' THEN 1 ELSE 0 END) = 1 THEN 'QUOTA_BREACH' END,
    CASE WHEN MAX(CASE WHEN flags LIKE '%TANK_OVERFILL%' THEN 1 ELSE 0 END) = 1 THEN 'TANK_OVERFILL' END,
    CASE WHEN MAX(CASE WHEN flags LIKE '%PLATE_MISMATCH%' THEN 1 ELSE 0 END) = 1 THEN 'PLATE_MISMATCH' END,
    CASE WHEN COUNT(DISTINCT qr_id) >= 3 THEN 'MULTI_QR_OWNER' END,
    CASE WHEN MAX(CASE WHEN flags LIKE '%JERRYCAN%' THEN 1 ELSE 0 END) = 1 THEN 'JERRYCAN' END
  ) AS flags,
  CONCAT(
    'Pemilik ', owner_id, ' (', MAX(owner_name), '): ',
    CAST(COUNT(DISTINCT qr_id) AS STRING), ' QR, ', CAST(COUNT(*) AS STRING), ' transaksi ditandai di ',
    LISTAGG(DISTINCT station_town), ', total ', CAST(ROUND(SUM(volume_l), 1) AS STRING), ' L. Rincian: ',
    LISTAGG(CONCAT('[', qr_id, ' ', station_town, ' ', CAST(volume_l AS STRING), ' L: ', flags, ']'), ' ')
  ) AS summary
FROM TABLE(
  SESSION(TABLE flagged_sales PARTITION BY owner_id, DESCRIPTOR(event_time), INTERVAL '60' MINUTE)
)
GROUP BY owner_id, window_start, window_end;
