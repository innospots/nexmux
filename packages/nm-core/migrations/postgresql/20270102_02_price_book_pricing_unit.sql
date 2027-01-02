-- Add pricing unit to price books: CURRENCY (currency per 1M tokens) or CREDIT (tokens per credit).
ALTER TABLE nm_price_book ADD COLUMN pricing_unit VARCHAR(16) NOT NULL DEFAULT 'CURRENCY';
