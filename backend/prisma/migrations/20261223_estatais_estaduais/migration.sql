-- Estatais estaduais (DESO, Banese) declaradas como municipais no PNCP.
-- Mesma regra de src/lib/state-organ.ts. Nada se perde: vão para quarentena.
CREATE FUNCTION pg_temp.plain(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(translate(coalesce(t, ''), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$$;
CREATE FUNCTION pg_temp.is_state_company(organ text, city text, state text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT state IS NOT NULL
     AND pg_temp.plain(organ) ~ ('\m(d[eoa]|estado) ' || pg_temp.plain(state) || '\M')
     AND pg_temp.plain(organ) !~ '\mmunicip|\mprefeitura\M|\mcamara\M|\mfundo\M'
     AND position(pg_temp.plain(city) in pg_temp.plain(organ)) = 0
     AND pg_temp.plain(organ) ~ '\m(companhia|cia|banco|empresa|centrais|loteria)\M|\ms\.? ?/?a\.?$|\mestad(o|ual)\M'
$$;

INSERT INTO "procurements_quarantine" ("id", "municipalityId", "externalId", "organ", "object", "awardedValue", "rawData", "quarantinedAt", "reason")
SELECT p."id", p."municipalityId", p."externalId", p."organ", p."object", p."awardedValue", p."rawData", now(), 'estatal_estadual'
  FROM "procurements" p JOIN "municipalities" m ON m."id" = p."municipalityId" LEFT JOIN "states" s ON s."id" = m."stateId"
 WHERE p."externalId" LIKE 'PNCP:%' AND pg_temp.is_state_company(p."organ", m."city", s."name");

CREATE TABLE "contracts_quarantine" AS
SELECT c."id", c."municipalityId", c."externalId", c."organ", c."object", c."currentValue", c."rawData",
       now() AS "quarantinedAt", 'estatal_estadual'::text AS "reason"
  FROM "contracts" c JOIN "municipalities" m ON m."id" = c."municipalityId" LEFT JOIN "states" s ON s."id" = m."stateId"
 WHERE c."externalId" LIKE 'PNCP:%' AND pg_temp.is_state_company(c."organ", m."city", s."name");

DELETE FROM "public_asset_records"
 WHERE "procurementId" IN (SELECT "id" FROM "procurements_quarantine") OR "contractId" IN (SELECT "id" FROM "contracts_quarantine");
DELETE FROM "contracts" WHERE "id" IN (SELECT "id" FROM "contracts_quarantine");
DELETE FROM "procurements" WHERE "id" IN (SELECT "id" FROM "procurements_quarantine");
DELETE FROM "organ_units" o USING "municipalities" m, "states" s
 WHERE m."id" = o."municipalityId" AND s."id" = m."stateId" AND pg_temp.is_state_company(o."name", m."city", s."name");
