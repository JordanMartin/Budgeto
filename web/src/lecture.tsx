import { createContext, useContext } from 'react';

/**
 * Lecture seule : membre invité en consultation dans l'espace ouvert. Le serveur refuse déjà toute modification ;
 * l'interface masque en plus ce qui modifie (attribut `data-ecriture`, masqué par la feuille de style sous
 * `.lecture-seule`) et rend les formulaires non modifiables là où ils servent aussi à consulter.
 */
export const LectureSeule = createContext(false);
export const useLectureSeule = () => useContext(LectureSeule);
