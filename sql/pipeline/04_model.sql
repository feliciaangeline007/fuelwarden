-- Managed Model Inference: Confluent runs Claude in the compute pool's region, so no LLM key is needed.
CREATE MODEL IF NOT EXISTS fuelwarden_llm
INPUT (prompt STRING)
OUTPUT (response STRING)
WITH (
  'provider' = 'confluent',
  'task' = 'text_generation',
  'confluent.model' = 'anthropic.claude-sonnet-4-6'
);
