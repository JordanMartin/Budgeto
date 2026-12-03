-- L'application ne connaît plus la banque une fois les données importées : la catégorie fournie par le
-- fichier n'est plus gardée en texte (catégorie « de la banque »), elle devient à l'import une catégorie
-- ordinaire de l'application, retenue comme catégorie d'import de l'opération. Les règles passent toujours
-- devant, une catégorie choisie à la main aussi.
ALTER TABLE "transaction" ADD COLUMN categorie_import_id INTEGER REFERENCES category(id) ON DELETE SET NULL;

-- Catégorie déjà posée depuis le fichier : c'est elle.
UPDATE "transaction" SET categorie_import_id = category_id WHERE category_source = 'bourso';
-- Sinon (règle ou choix à la main par-dessus) : la catégorie de l'application qui porte ce nom, comme à l'import.
UPDATE "transaction" SET categorie_import_id = (
  SELECT c.id FROM category c LEFT JOIN category p ON p.id = c.parent_id
  WHERE c.nom = "transaction".categorie_bourso
    AND (CASE WHEN "transaction".categorie_parente_bourso IS NULL OR "transaction".categorie_parente_bourso = "transaction".categorie_bourso
              THEN c.parent_id IS NULL
              ELSE p.nom = "transaction".categorie_parente_bourso END)
  LIMIT 1
)
WHERE categorie_import_id IS NULL AND categorie_bourso IS NOT NULL;

UPDATE "transaction" SET category_source = 'import' WHERE category_source = 'bourso';

ALTER TABLE "transaction" DROP COLUMN categorie_bourso;
ALTER TABLE "transaction" DROP COLUMN categorie_parente_bourso;
