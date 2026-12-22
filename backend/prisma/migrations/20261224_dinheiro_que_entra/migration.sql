-- Dinheiro que o município recebe, mas o PNCP registra como despesa.
-- Mesma regra de src/lib/revenue.ts. Só marca registros; nada é apagado.
ALTER TABLE "contracts" ADD COLUMN "revenueBasis" TEXT;
ALTER TABLE "procurements" ADD COLUMN "isRevenue" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "procurements" ADD COLUMN "revenueBasis" TEXT;

CREATE FUNCTION pg_temp.plain(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(trim(regexp_replace(lower(translate(coalesce(t, ''),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')), '\s+', ' ', 'g')),
    '^(\[[^\]]*\][ -]*)+', '')
$$;
CREATE FUNCTION pg_temp.incoming(object text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT o ~ 'captacao de recursos.{0,80}patrocinio'
      OR o ~ '(credenciamento|chamamento|selecao|interessad[ao]s).{0,200}(aquisicao de|adquirir) cotas de patrocinio'
      OR o ~ 'explorar.{0,60}gestao da folha'
      OR o ~ '^(permissao|concessao|autorizacao|cessao)( de uso)? (onerosa|remunerada).{0,60}\y(area|espaco|imovel|imoveis|quiosque|box|boxes|bem|bens|predio|terreno|loja|cantina|lanchonete|ativo)s?\y'
      OR o ~ '\yuso oneroso\y.{0,80}\y(area|espaco|imovel|imoveis|quiosque|box|boxes|bem|bens|predio|terreno|loja|cantina|lanchonete|ativo)s? public'
      OR (o ~ '^(constitui objeto da presente licitacao )?(a )?alienacao\y.{0,60}\y(bem|bens|imovel|imoveis|veiculos?|terrenos?|lotes?)\y'
          AND o !~ 'alienacao.{0,20}fiduciaria')
    FROM (SELECT pg_temp.plain(object) AS o) t
$$;

UPDATE "contracts" SET "revenueBasis" = 'source' WHERE "isRevenue";
UPDATE "contracts" SET "isRevenue" = true, "revenueBasis" = 'text' WHERE NOT "isRevenue" AND pg_temp.incoming("object");
UPDATE "procurements" SET "isRevenue" = true, "revenueBasis" = 'text'
 WHERE pg_temp.incoming("object") OR pg_temp.plain("modality") ~ '^leilao\y';
UPDATE "procurements" p SET "isRevenue" = true, "revenueBasis" = 'contract'
 WHERE NOT p."isRevenue"
   AND EXISTS (SELECT 1 FROM "contracts" c WHERE c."procurementId" = p."id" AND c."isRevenue")
   AND NOT EXISTS (SELECT 1 FROM "contracts" c WHERE c."procurementId" = p."id" AND NOT c."isRevenue");

DELETE FROM "public_asset_records" a
 WHERE a."nature" <> 'disposal'
   AND (a."procurementId" IN (SELECT "id" FROM "procurements" WHERE "isRevenue")
     OR a."contractId" IN (SELECT "id" FROM "contracts" WHERE "isRevenue"));
