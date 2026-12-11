-- HUB-171: método de pagamento (cash/card) ao marcar inscrição de torneio como paga.
-- Espelha bar_tabs.payment_method. Coluna aditiva — Tour e apps que não a leem continuam OK.

ALTER TABLE players
  ADD COLUMN IF NOT EXISTS payment_method text
  CHECK (payment_method IS NULL OR payment_method IN ('cash', 'card'));

COMMENT ON COLUMN players.payment_method IS
  'Método usado no clube ao marcar pagamento da inscrição: cash | card. NULL se pending/exempt.';
