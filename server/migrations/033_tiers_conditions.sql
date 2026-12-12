-- Conditions de libellé d'un tiers : en plus de ses libellés nettoyés (marchand_alias), un tiers peut se
-- reconnaître à des conditions sur le libellé complet de l'opération. JSON : liste de règles, dont une seule
-- suffit ; chaque règle est une liste de conditions qui doivent toutes valoir :
--   [[{"op": "contient", "valeur": "LOYER"}, {"op": "ne_contient_pas", "valeur": "CAF"}], [{"op": "egal", "valeur": "…"}]]
-- op : contient | egal (est exactement) | ne_contient_pas. Voir domain/marchands.ts (conditionsValent).
ALTER TABLE marchand ADD COLUMN conditions TEXT;
