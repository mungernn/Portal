-- Payment detail corrections (Dec 2026): during reconciliation the Project Manager corrects a wrongly entered detail of
-- a card / UPI / online banking / cheque / DD payment - UTR or cheque / DD number, date, bank, branch, card details, or
-- the mode within the same kind (e.g. UPI <-> Online Banking, Cheque <-> DD). Never the amount. Each correction is logged
-- here with the old and new values and the reason (paymentDetailCorrection.service.ts).
CREATE TABLE IF NOT EXISTS payment_detail_corrections (
  id               BIGSERIAL PRIMARY KEY,
  receipt_no       VARCHAR(32) NOT NULL REFERENCES transactions(receipt_no) ON UPDATE CASCADE,
  changes          JSONB NOT NULL,
  reason           VARCHAR(300) NOT NULL,
  corrected_by     VARCHAR(128) NOT NULL,
  corrected_by_id  BIGINT,
  corrected_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_detail_corrections_receipt ON payment_detail_corrections (receipt_no, corrected_at DESC);
