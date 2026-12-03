-- Plus de catégorisation par IA : les suggestions non validées sont retirées (les opérations retombent
-- sur leurs règles, leur catégorie d'import ou sans catégorie), les règles issues d'une suggestion
-- validée restent comme des corrections ordinaires.
UPDATE "transaction" SET category_id = NULL, category_source = NULL WHERE category_source = 'llm';
UPDATE rule SET origine = 'correction' WHERE origine = 'llm';
DROP TABLE IF EXISTS llm_suggestion;
