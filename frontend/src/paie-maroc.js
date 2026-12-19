// Copie du moteur de calcul du serveur (backend/src/paie-maroc.js) pour l'aperçu en direct ; le serveur recalcule et fait foi.
// Calcul de la paie marocaine (salariés du secteur privé affiliés à la CNSS).
// Tous les taux sont des PARAMÈTRES modifiables dans l'application (écran RH > Paramètres de paie) :
// les valeurs ci-dessous ne sont que celles proposées par défaut (barème 2026). À faire valider par le comptable de la société.

export const PARAMETRES_DEFAUT = {
  annee: 2026,
  jours_mois: 26,            // jours ouvrables payés dans un mois complet
  heures_mois: 191,          // heures légales mensuelles (base du taux horaire)
  cnss_plafond: 6000,        // plafond mensuel des prestations sociales CNSS
  // Part salariale (%)
  cnss_sal: 4.48,            // prestations sociales (court + long terme), plafonnées
  amo_sal: 2.26,             // AMO, sans plafond
  // Part patronale (%)
  af_pat: 6.40,              // allocations familiales, sans plafond
  ps_pat: 8.98,              // prestations sociales (court terme 1,05 + long terme 7,93), plafonnées
  amo_pat: 4.11,             // AMO (dont 1,85 participation solidarité), sans plafond
  tfp_pat: 1.60,             // taxe de formation professionnelle, sans plafond
  // Frais professionnels (art. 59 CGI)
  fp_seuil_annuel: 78000,    // revenu brut imposable annuel en dessous duquel le taux bas s'applique
  fp_taux_bas: 35, fp_plafond_bas_annuel: 30000,
  fp_taux_haut: 25, fp_plafond_haut_annuel: 35000,
  fp_apres_cotisations: true,  // base des frais pro : brut imposable après CNSS/AMO (true, pratique courante) ou brut imposable (false)
  // IR : barème annuel [plafond de la tranche (null = au-delà), taux %, somme à déduire]
  ir_bareme: [[40000, 0, 0], [60000, 10, 4000], [80000, 20, 10000], [100000, 30, 18000], [180000, 34, 22000], [null, 37, 27400]],
  famille_par_personne_annuel: 600, famille_max_personnes: 6,
  // Prime d'ancienneté (Code du travail, art. 350) : [années de service, taux %]
  anciennete: [[2, 5], [5, 10], [12, 15], [20, 20], [25, 25]],
  // Heures supplémentaires : majorations (%)
  hs_25: 25, hs_50: 50, hs_100: 100,
};

const r2 = (x) => { const v = Number(x); return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0; };
const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

export function fusionnerParametres(p) {
  const out = { ...PARAMETRES_DEFAUT, ...(p || {}) };
  if (!Array.isArray(out.ir_bareme) || !out.ir_bareme.length) out.ir_bareme = PARAMETRES_DEFAUT.ir_bareme;
  if (!Array.isArray(out.anciennete)) out.anciennete = PARAMETRES_DEFAUT.anciennete;
  return out;
}

// Années de service complètes à la fin de la période
export function anneesService(dateEmbauche, finPeriode) {
  if (!dateEmbauche) return 0;
  const d = new Date(String(dateEmbauche).slice(0, 10) + 'T00:00:00Z'), f = new Date(String(finPeriode).slice(0, 10) + 'T00:00:00Z');
  let a = f.getUTCFullYear() - d.getUTCFullYear();
  if (f.getUTCMonth() < d.getUTCMonth() || (f.getUTCMonth() === d.getUTCMonth() && f.getUTCDate() < d.getUTCDate())) a -= 1;
  return Math.max(0, a);
}
export function tauxAnciennete(annees, p) {
  let t = 0;
  for (const [a, taux] of [...p.anciennete].sort((x, y) => x[0] - y[0])) if (annees >= a) t = taux;
  return t;
}
export function irAnnuel(rni, p) {
  for (const [plafond, taux, ded] of p.ir_bareme) if (plafond == null || rni <= plafond) return Math.max(0, rni * taux / 100 - ded);
  return 0;
}

/**
 * e : { salaire_base, date_embauche, nb_charges, taux_cimr, mutuelle }
 * v : { jours, hs25, hs50, hs100, primes: [{ libelle, montant, imposable }], avance, autres_retenues, fin_periode }
 * Renvoie le détail du bulletin (montants mensuels arrondis au centime).
 */
export function calculerBulletin(e, v, parametres) {
  const p = fusionnerParametres(parametres);
  const base = n(e.salaire_base);
  const jours = v.jours == null || v.jours === '' ? p.jours_mois : Math.max(0, Math.min(n(v.jours), p.jours_mois));
  const salaireBase = r2(base * jours / p.jours_mois);
  const tauxHoraire = p.heures_mois > 0 ? base / p.heures_mois : 0;
  const montantHs = r2(tauxHoraire * (n(v.hs25) * (1 + p.hs_25 / 100) + n(v.hs50) * (1 + p.hs_50 / 100) + n(v.hs100) * (1 + p.hs_100 / 100)));
  const annees = anneesService(e.date_embauche, v.fin_periode);
  const tauxAnc = tauxAnciennete(annees, p);
  const primeAnc = r2((salaireBase + montantHs) * tauxAnc / 100);
  const primes = (Array.isArray(v.primes) ? v.primes : []).filter((x) => n(x.montant) > 0).map((x) => ({ libelle: String(x.libelle || 'Prime').slice(0, 80), montant: r2(x.montant), imposable: x.imposable !== false }));
  const primesImp = r2(primes.filter((x) => x.imposable).reduce((s, x) => s + x.montant, 0));
  const indemnites = r2(primes.filter((x) => !x.imposable).reduce((s, x) => s + x.montant, 0));

  const sbi = r2(salaireBase + montantHs + primeAnc + primesImp);        // salaire brut imposable
  const brut = r2(sbi + indemnites);                                    // brut global (avec indemnités exonérées)
  const assietteCnss = Math.min(sbi, p.cnss_plafond);
  const cnssSal = r2(assietteCnss * p.cnss_sal / 100);
  const amoSal = r2(sbi * p.amo_sal / 100);
  const cimrSal = r2(sbi * n(e.taux_cimr) / 100);
  const mutuelle = r2(e.mutuelle);
  const cotisations = r2(cnssSal + amoSal + cimrSal + mutuelle);

  const basse = sbi * 12 <= p.fp_seuil_annuel;
  const tauxFp = basse ? p.fp_taux_bas : p.fp_taux_haut;
  const plafondFp = (basse ? p.fp_plafond_bas_annuel : p.fp_plafond_haut_annuel) / 12;
  const baseFp = p.fp_apres_cotisations ? Math.max(0, sbi - cotisations) : sbi;
  const fraisPro = r2(Math.min(baseFp * tauxFp / 100, plafondFp));
  const sni = r2(Math.max(0, sbi - cotisations - fraisPro));            // salaire net imposable

  const irBrut = r2(irAnnuel(sni * 12, p) / 12);
  const nbCharges = Math.max(0, Math.min(Math.trunc(n(e.nb_charges)), p.famille_max_personnes));
  const dedFamille = r2(Math.min(irBrut, nbCharges * p.famille_par_personne_annuel / 12));
  const ir = r2(Math.max(0, irBrut - dedFamille));

  const avance = r2(v.avance), autres = r2(v.autres_retenues);
  const net = r2(brut - cotisations - ir - avance - autres);

  const afPat = r2(sbi * p.af_pat / 100), psPat = r2(assietteCnss * p.ps_pat / 100), amoPat = r2(sbi * p.amo_pat / 100), tfpPat = r2(sbi * p.tfp_pat / 100);
  const cimrPat = r2(sbi * n(e.taux_cimr) / 100);
  const chargesPat = r2(afPat + psPat + amoPat + tfpPat + cimrPat);

  return {
    jours, salaire_base: salaireBase, taux_horaire: r2(tauxHoraire), montant_hs: montantHs, annees_service: annees, taux_anciennete: tauxAnc, prime_anciennete: primeAnc,
    primes, primes_imposables: primesImp, indemnites, sbi, brut,
    cnss_sal: cnssSal, amo_sal: amoSal, cimr_sal: cimrSal, mutuelle, taux_frais_pro: tauxFp, frais_pro: fraisPro, sni,
    ir_brut: irBrut, nb_charges: nbCharges, deduction_famille: dedFamille, ir, avance, autres_retenues: autres, net,
    af_pat: afPat, ps_pat: psPat, amo_pat: amoPat, tfp_pat: tfpPat, cimr_pat: cimrPat, charges_patronales: chargesPat,
    cout_total: r2(brut + chargesPat),
    // Montants dus aux organismes pour ce salarié
    du_cnss: r2(cnssSal + amoSal + afPat + psPat + amoPat + tfpPat),     // déclaration CNSS (Damancom), TFP incluse
    du_ir: ir,
    du_cimr: r2(cimrSal + cimrPat),
  };
}
