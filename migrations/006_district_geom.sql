-- Tuman chegarasi (tashqi halqalar, [[lon,lat],...] ro'yxati): joylarni koordinata bo'yicha qayta joylash uchun
ALTER TABLE districts ADD COLUMN IF NOT EXISTS geom JSONB;
