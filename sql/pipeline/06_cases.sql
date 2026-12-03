-- Run the agent on every new risk signal; each verdict lands in `cases`.
CREATE TABLE cases AS
SELECT signal_id, owner_id, owner_name, flags, qr_ids, station_ids, total_volume_l, window_start, window_end, status, response
FROM risk_signals /*+ OPTIONS('kafka.consumer.isolation-level' = 'read-uncommitted') */,
  LATERAL TABLE(AI_RUN_AGENT('fuel_investigator', summary, signal_id));
