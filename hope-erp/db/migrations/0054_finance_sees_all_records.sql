-- Finance sees all records (owner's decision, 21 Dec 2026). Project managers now record donations
-- and issue receipts; with "own records" Finance could not void those receipts or reverse those
-- payments. Every other role keeps its setting, and a super admin can still change this one in
-- Admin → Roles.
SET search_path = app, public;

UPDATE roles SET data_scope = 'all' WHERE code = 'finance';
