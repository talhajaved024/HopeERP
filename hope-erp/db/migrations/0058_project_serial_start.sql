-- Project serials continue from the club's Excel file (21 Dec 2026).
--
--  * Last numbers used there: H 183 (FH01183-026), M 1060 (FM011060-026), Solar 50 (FS0150-026).
--    Three entries far above their neighbours are typing mistakes and are left out: FM012519-026
--    (between 518 and 520), FM016776-026 (676 is unused) and FS01120-026 (after 119 = 1 donor, no. 19).
--  * Excel writes at least 2 digits for the number, not 3: FS0150-026 is 1 donor, number 50.
SET search_path = app, public;

UPDATE project_series s SET last_number = v.n
FROM (VALUES ('H', 183), ('M', 1060), ('S', 50)) AS v (code, n)
WHERE s.code = v.code AND s.last_number IS NULL;

CREATE OR REPLACE FUNCTION project_serial(p_series text, p_donors integer, p_no integer, p_year integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'F' || p_series
      || lpad(p_donors::text, greatest(2, length(p_donors::text)), '0')
      || lpad(p_no::text, greatest(2, length(p_no::text)), '0')
      || '-0' || lpad((p_year % 100)::text, 2, '0')
$$;

UPDATE projects p
SET project_code = project_serial(p.serial_series, (
  SELECT count(DISTINCT d.donor_id)::int FROM donation_allocations a JOIN donations d ON d.id = a.donation_id WHERE a.project_id = p.id
), p.serial_no, p.serial_year)
WHERE p.serial_series IS NOT NULL AND p.serial_no < 100;
