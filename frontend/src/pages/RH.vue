<template>
  <div class="page rh-page" :class="{ 'en-impression': aImprimer.length }" style="max-width: 1300px">
    <div class="titre-page no-print">
      <div><div class="surtitre">Ressources humaines</div><h1 style="margin-top: 6px">RH et paie</h1>
        <div class="petit discret">Personnel, présence, ouvriers déclarés à la CNSS et paie mensuelle (CNSS, AMO, IR).</div></div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <button v-if="can('rh', 'ajouter') && can('rh', 'montants')" class="btn" @click="ficheP = vierge()"><Icone nom="plus" />Employé</button>
        <button v-if="can('rh', 'ajouter')" class="btn or" @click="nouvelleP = { periode: aujourdhui().slice(0, 7) }"><Icone nom="plus" />Préparer une paie</button></div>
    </div>

    <template v-if="!paieId">
      <div class="bascules no-print" style="margin-bottom: 14px">
        <button v-for="(l, k) in ONGLETS" :key="k" class="bascule" :class="{ actif: onglet === k }" @click="onglet = k">{{ l }}</button></div>

      <!-- Paies -->
      <template v-if="onglet === 'paies'">
        <div class="carte" style="padding: 0"><div class="defile" style="border-radius: 16px">
          <table class="tableau" style="min-width: 900px">
            <thead><tr><th>Mois</th><th class="d">Bulletins</th><th class="d">Brut</th><th class="d">Net à verser</th><th class="d">CNSS + IR</th><th class="d">Charge</th><th class="d">Reste à payer</th><th>Statut</th></tr></thead>
            <tbody>
              <tr v-for="p in paies" :key="p.paie_id" class="cliquable" @click="ouvrir(p.paie_id)">
                <td><b>{{ cap(libPeriode(p.periode)) }}</b></td><td class="d">{{ p.nb_personnel }} pers. · {{ p.nb_ouvriers }} ouv.</td>
                <td class="d nb">{{ nombre(p.total_brut) }}</td><td class="d nb">{{ nombre(p.total_net) }}</td><td class="d nb">{{ nombre(p.total_cnss + p.total_ir) }}</td>
                <td class="d nb"><b>{{ nombre(p.charge) }}</b></td>
                <td class="d nb">{{ p.statut === 'validee' ? nombre(p.reste_salaires + p.reste_cnss + p.reste_ir + p.reste_cimr) : '—' }}</td>
                <td><span class="pastille" :class="p.statut === 'validee' ? 'vert' : 'or'">{{ p.statut === 'validee' ? 'Validée' : 'En préparation' }}</span></td></tr>
              <tr v-if="!paies.length"><td colspan="8" class="vide">Aucune paie. Ajoutez le personnel, déclarez les ouvriers concernés, puis « Préparer une paie ».</td></tr>
            </tbody></table></div></div>
        <div class="info" style="margin-top: 12px">La charge compte dès la <b>validation</b> de la paie : coût total du personnel (au budget de son chantier s'il y est affecté, sinon en frais généraux) et, pour les ouvriers déclarés, les charges patronales (leur salaire est déjà compté au pointage). Les versements se saisissent ensuite au registre de caisse.</div>
      </template>

      <!-- Personnel -->
      <template v-else-if="onglet === 'personnel'">
        <div class="carte" style="padding: 0"><div class="defile" style="border-radius: 16px">
          <table class="tableau" style="min-width: 860px">
            <thead><tr><th>Employé</th><th>Fonction</th><th>Affectation</th><th>Embauche</th><th>N° CNSS</th><th class="d">Charges</th><th v-if="can('rh', 'montants')" class="d">Salaire de base</th><th class="no-print"></th></tr></thead>
            <tbody>
              <tr v-for="e in personnel" :key="e.id" :style="{ opacity: e.actif ? 1 : 0.55 }">
                <td><b>{{ e.nom }} {{ e.prenom }}</b><div v-if="e.cin || e.matricule" class="petit discret">{{ [e.matricule, e.cin].filter(Boolean).join(' · ') }}</div></td>
                <td>{{ e.fonction || '—' }}</td><td><span class="pastille" :class="e.chantier_id ? '' : 'or'">{{ e.chantier_nom || 'Frais généraux' }}</span></td>
                <td>{{ jj(e.date_embauche) }}<div v-if="e.date_sortie" class="petit discret">sortie {{ jj(e.date_sortie) }}</div></td>
                <td class="nb">{{ e.num_cnss || '—' }}</td><td class="d">{{ e.nb_charges }}</td><td v-if="can('rh', 'montants')" class="d nb">{{ nombre(e.salaire_base) }}</td>
                <td class="no-print" style="white-space: nowrap">
                  <button v-if="can('rh', 'modifier')" class="btn lien petit" @click="ficheP = { ...e, primes_fixes: (e.primes_fixes || []).map((x) => ({ ...x })) }">Modifier</button>
                  <button v-if="!e.actif && can('rh', 'modifier')" class="btn lien petit" @click="reintegrer(e)">Réintégrer</button>
                  <button v-if="e.actif && can('rh', 'supprimer')" class="btn lien petit" style="color: var(--rouge)" @click="supprimerP(e)">{{ e.nb_bulletins ? 'Archiver' : 'Supprimer' }}</button></td></tr>
              <tr v-if="!personnel.length"><td colspan="8" class="vide">Aucun employé. Le personnel regroupe le bureau, l'encadrement et les mensuels ; les ouvriers restent gérés au pointage des chantiers.</td></tr>
            </tbody></table></div></div>
      </template>

      <!-- Présence -->
      <template v-else-if="onglet === 'presence'">
        <div class="carte ligne no-print" style="gap: 10px; flex-wrap: wrap; padding: 12px 14px; margin-bottom: 12px">
          <label class="petit">Mois <input v-model="moisPres" type="month" class="filtre"></label>
          <span class="petit discret">Cliquez une case pour changer : <b>·</b> présent, <b>½</b> demi-journée, <b>A</b> absent, <b>C</b> congé payé, <b>M</b> maladie, <b>F</b> férié. Un jour non saisi compte comme présent.</span>
        </div>
        <div v-if="pres" class="carte" style="padding: 0"><div class="defile" style="border-radius: 16px">
          <table class="tableau grille-pres">
            <thead><tr><th>Employé</th><th v-for="j in joursMois" :key="j.d" :class="{ we: j.we }">{{ j.n }}</th><th class="d">Jours payés</th></tr></thead>
            <tbody>
              <tr v-for="e in pres.personnel" :key="e.id">
                <td style="white-space: nowrap"><b>{{ e.nom }}</b> {{ e.prenom }}</td>
                <td v-for="j in joursMois" :key="j.d" class="case" :class="[etatDe(e.id, j.d), { we: j.we, verrou: pres.verrou }]" @click="basculer(e.id, j.d)">{{ SIGLES[etatDe(e.id, j.d)] }}</td>
                <td class="d nb"><b>{{ joursPayes(e.id) }}</b></td></tr>
              <tr v-if="!pres.personnel.length"><td :colspan="joursMois.length + 2" class="vide">Aucun employé sur ce mois.</td></tr>
            </tbody></table></div></div>
        <div v-if="pres?.verrou" class="info" style="margin-top: 10px">La paie de ce mois est validée : la présence n'est plus modifiable.</div>
      </template>

      <!-- Ouvriers déclarés -->
      <template v-else-if="onglet === 'ouvriers'">
        <div class="info" style="margin-bottom: 12px">Les ouvriers de l'équipe SOFAP déclarés à la CNSS reçoivent un bulletin mensuel calculé sur leurs gains pointés. Ils restent payés aux paies de chantier : leurs retenues (CNSS, AMO, IR) y sont déduites automatiquement le mois suivant.</div>
        <div class="carte" style="padding: 0"><div class="defile" style="border-radius: 16px">
          <table class="tableau" style="min-width: 860px">
            <thead><tr><th>Ouvrier</th><th>Chantier</th><th>Déclaré CNSS</th><th>N° CNSS</th><th>Embauche</th><th>Situation</th><th class="d">Charges</th><th class="no-print"></th></tr></thead>
            <tbody>
              <tr v-for="o in ouvriers" :key="o.id">
                <td><b>{{ o.nom }} {{ o.prenom }}</b><div class="petit discret">{{ [o.metier, o.type_paie].filter(Boolean).join(' · ') }}</div></td><td>{{ o.chantier_nom }}</td>
                <td><span class="pastille" :class="o.declare_cnss ? 'vert' : ''">{{ o.declare_cnss ? 'Oui' : 'Non' }}</span></td>
                <td class="nb">{{ o.num_cnss || '—' }}</td><td>{{ jj(o.date_embauche) || '—' }}</td><td>{{ SITUATIONS[o.situation] }}</td><td class="d">{{ o.nb_charges }}</td>
                <td class="no-print"><button v-if="can('rh', 'modifier')" class="btn lien petit" @click="ficheO = { ...o }">Modifier</button></td></tr>
              <tr v-if="!ouvriers.length"><td colspan="8" class="vide">Aucun ouvrier actif dans l'équipe SOFAP.</td></tr>
            </tbody></table></div></div>
      </template>

      <!-- Paramètres -->
      <template v-else-if="onglet === 'parametres' && params">
        <div class="info" style="margin-bottom: 12px">Taux proposés par défaut : barème 2026. <b>À faire vérifier par le comptable</b> et à mettre à jour si la loi change. Une paie garde les taux en vigueur au moment où elle a été préparée ou actualisée.</div>
        <div class="carte">
          <div v-for="[g, champs] in CHAMPS" :key="g" style="margin-bottom: 14px"><div class="etiquette" style="margin-bottom: 6px">{{ g }}</div>
            <div class="grille g4" style="gap: 10px"><label v-for="[k, l] in champs" :key="k" class="champ">{{ l }}<input v-model.number="pf[k]" type="number" step="0.01" min="0" :disabled="!can('rh', 'valider')"></label></div></div>
          <label class="petit ligne" style="gap: 6px; margin-bottom: 14px"><input v-model="pf.fp_apres_cotisations" type="checkbox" :disabled="!can('rh', 'valider')"> Frais professionnels calculés sur le brut imposable <b>après</b> CNSS / AMO</label>
          <div class="grille g2" style="gap: 18px">
            <div><div class="etiquette" style="margin-bottom: 6px">Barème IR annuel (plafond vide = dernière tranche)</div>
              <div v-for="(t, i) in pf.ir_bareme" :key="'ir' + i" class="grille g3" style="gap: 8px; margin-bottom: 6px">
                <label class="champ">Jusqu'à (Dhs)<input v-model.number="t[0]" type="number" step="1" :disabled="!can('rh', 'valider')"></label>
                <label class="champ">Taux (%)<input v-model.number="t[1]" type="number" step="0.01" :disabled="!can('rh', 'valider')"></label>
                <label class="champ">À déduire<input v-model.number="t[2]" type="number" step="0.01" :disabled="!can('rh', 'valider')"></label></div></div>
            <div><div class="etiquette" style="margin-bottom: 6px">Prime d'ancienneté</div>
              <div v-for="(t, i) in pf.anciennete" :key="'an' + i" class="grille g2" style="gap: 8px; margin-bottom: 6px">
                <label class="champ">À partir de (années)<input v-model.number="t[0]" type="number" step="1" :disabled="!can('rh', 'valider')"></label>
                <label class="champ">Taux (%)<input v-model.number="t[1]" type="number" step="0.01" :disabled="!can('rh', 'valider')"></label></div></div>
          </div>
          <div v-if="can('rh', 'valider')" class="pied-fenetre"><button class="btn" @click="pf = JSON.parse(JSON.stringify(params.defaut))">Valeurs 2026 par défaut</button>
            <button class="btn noir" @click="enregistrerParams">Enregistrer</button></div>
        </div>
      </template>
    </template>

    <!-- Détail d'une paie -->
    <template v-else>
      <button class="btn lien no-print" style="padding-left: 0" @click="paieId = null">← Retour aux paies</button>
      <div v-if="!detail" class="vide">Chargement…</div>
      <template v-else>
        <div class="titre-page no-print" style="margin-top: 4px">
          <div><h1>Paie de {{ libPeriode(detail.periode) }}</h1>
            <div class="petit discret"><span class="pastille" :class="detail.statut === 'validee' ? 'vert' : 'or'">{{ detail.statut === 'validee' ? 'Validée' : 'En préparation' }}</span>
              <template v-if="detail.valide_le"> le {{ jj(String(detail.valide_le).slice(0, 10)) }} par {{ detail.valide_par_nom }}</template></div></div>
          <div class="ligne" style="gap: 8px; flex-wrap: wrap">
            <button class="btn" @click="imprimer(detail.bulletins)">Imprimer les bulletins</button>
            <button class="btn" @click="exporter">État de paie (CSV)</button>
            <template v-if="brouillon">
              <button v-if="can('rh', 'modifier')" class="btn" @click="action('actualiser', 'Reprendre les fiches, la présence, les pointages et les paramètres actuels, et ajouter les nouveaux ? Les heures, primes et retenues saisies sont gardées.', 'Actualiser')">Actualiser</button>
              <button v-if="can('rh', 'supprimer')" class="btn" @click="supprimerPaie">Supprimer</button>
              <button v-if="can('rh', 'valider')" class="btn noir" @click="action('valider', `Valider la paie de ${libPeriode(detail.periode)} ? Sa charge (${dhs(detail.charge, 2)}) compte alors au budget des chantiers et en frais généraux, et les retenues des ouvriers seront déduites à leur prochaine paie de chantier.`, 'Valider la paie')">Valider la paie</button></template>
            <button v-else-if="can('rh', 'valider')" class="btn" @click="action('devalider', 'Remettre cette paie en préparation ? Possible seulement si aucun règlement n\'est saisi et qu\'aucune retenue d\'ouvrier n\'a encore été déduite.', 'Remettre en préparation')">Remettre en préparation</button>
          </div>
        </div>
        <div class="grille g4 no-print" style="gap: 12px; margin-bottom: 14px">
          <div class="carte"><div class="petit discret">Salaire brut</div><b class="nb grand">{{ dhs(detail.total_brut, 2) }}</b><div class="petit discret">{{ detail.nb_personnel }} employé(s) · {{ detail.nb_ouvriers }} ouvrier(s)</div></div>
          <div class="carte"><div class="petit discret">Net à verser</div><b class="nb grand">{{ dhs(detail.total_net, 2) }}</b><div v-if="detail.statut === 'validee'" class="petit discret">reste {{ dhs(detail.reste_salaires, 2) }}</div></div>
          <div class="carte"><div class="petit discret">CNSS + IR à reverser</div><b class="nb grand">{{ dhs(detail.total_cnss + detail.total_ir + detail.total_cimr, 2) }}</b>
            <div class="petit discret">CNSS {{ dhs(detail.total_cnss, 2) }} · IR {{ dhs(detail.total_ir, 2) }}</div>
            <div v-if="detail.statut === 'validee' && can('caisse', 'ajouter')" class="ligne" style="gap: 6px; margin-top: 4px">
              <button v-if="detail.reste_cnss > 0" class="btn lien petit" style="padding-left: 0" @click="payer('cnss', null, detail.reste_cnss, `CNSS (cotisations + AMO + TFP) — paie ${libPeriode(detail.periode)}`)">Régler la CNSS</button>
              <button v-if="detail.reste_ir > 0" class="btn lien petit" @click="payer('ir', null, detail.reste_ir, `IR retenu à la source — paie ${libPeriode(detail.periode)}`)">Régler l'IR</button></div></div>
          <div class="carte noire"><div class="petit discret">Charge de la paie</div><b class="nb grand">{{ dhs(detail.charge, 2) }}</b>
            <div class="petit discret">chantiers {{ dhs(repartition.chantiers, 0) }} · frais généraux {{ dhs(repartition.fg, 0) }}<template v-if="brouillon"> (à la validation)</template></div></div>
        </div>
        <div class="carte no-print" style="padding: 0"><div class="defile" style="border-radius: 16px">
          <table class="tableau" style="min-width: 980px">
            <thead><tr><th>Salarié</th><th class="d">Jours</th><th class="d">Brut</th><th class="d">CNSS + AMO</th><th class="d">IR</th><th class="d">Net</th><th class="d">À verser</th><th class="d">Charge</th><th v-if="detail.statut === 'validee'" class="d">Payé</th><th></th></tr></thead>
            <tbody>
              <tr v-for="b in detail.bulletins" :key="b.id">
                <td><b>{{ b.employe.nom }} {{ b.employe.prenom }}</b><div class="puces"><span class="pastille" :class="b.ouvrier_id ? '' : 'or'">{{ b.ouvrier_id ? 'Ouvrier déclaré' : b.employe.fonction || 'Personnel' }}</span>
                  <span v-if="b.ouvrier_id && Number(b.a_retenir) > 0" class="pastille rouge">{{ nombre(b.a_retenir) }} à retenir<template v-if="b.avance_deduite"> · déduit</template></span></div></td>
                <td class="d nb">{{ b.ouvrier_id ? b.pointage.jours : b.calcul.jours }}</td><td class="d nb">{{ nombre(b.brut) }}</td><td class="d nb">{{ nombre(b.calcul.cnss_sal + b.calcul.amo_sal) }}</td>
                <td class="d nb">{{ nombre(b.calcul.ir) }}</td><td class="d nb">{{ nombre(b.net) }}</td><td class="d nb"><b>{{ nombre(b.a_verser) }}</b></td><td class="d nb">{{ nombre(b.charge) }}</td>
                <td v-if="detail.statut === 'validee'" class="d nb">{{ nombre(b.regle) }}</td>
                <td style="white-space: nowrap">
                  <button v-if="brouillon && can('rh', 'modifier')" class="btn lien petit" @click="ouvrirBulletin(b)">{{ b.ouvrier_id ? 'Primes' : 'Heures, primes, retenues' }}</button>
                  <button class="btn lien petit" @click="imprimer([b])">Imprimer</button>
                  <button v-if="brouillon && can('rh', 'modifier')" class="btn lien petit" style="color: var(--rouge)" @click="retirer(b)">Retirer</button>
                  <button v-if="detail.statut === 'validee' && b.a_verser - b.regle > 0.004 && can('caisse', 'ajouter')" class="btn lien petit" @click="payer('salaires', b.id, Math.round((b.a_verser - b.regle) * 100) / 100, `Salaire ${libPeriode(detail.periode)} — ${b.employe.nom} ${b.employe.prenom || ''}`.trim())">Payer</button></td></tr>
            </tbody></table></div></div>
        <div v-if="detail.reglements.length" class="carte no-print" style="margin-top: 14px"><div class="etiquette" style="margin-bottom: 8px">Règlements saisis au registre de caisse</div>
          <div v-for="r in detail.reglements" :key="r.id" class="entre petit" style="padding: 6px 0; border-bottom: 1px solid var(--trait-2)"><span>{{ jj(r.date_ecriture) }} — {{ r.libelle }} <span class="discret">({{ MODES[r.mode] }})</span></span><b class="nb">{{ dhs(r.montant, 2) }}</b></div></div>
        <div v-if="brouillon" class="info no-print" style="margin-top: 12px">Paie en préparation : la présence du personnel et les pointages des ouvriers sont repris automatiquement (« Actualiser » après une correction). Saisissez les heures supplémentaires, primes et avances, puis <b>validez la paie</b>.</div>
      </template>
    </template>

    <div class="impression">
      <BulletinImprime v-for="b in aImprimer" :key="b.id" :b="b" :societe="detail?.societe" :periode="cap(libPeriode(detail?.periode))" :parametres="detail?.parametres || {}" />
    </div>

    <!-- Nouvelle paie -->
    <div v-if="nouvelleP" class="voile" @click.self="nouvelleP = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 460px" @submit.prevent="creerPaie">
        <div class="entre"><h2>Préparer une paie</h2><button type="button" class="btn rond" aria-label="Fermer" @click="nouvelleP = null"><Icone nom="fermer" /></button></div>
        <label class="champ">Mois de paie<input v-model="nouvelleP.periode" type="month" required></label>
        <div class="petit discret">Un bulletin est créé pour chaque employé présent sur ce mois (d'après sa présence) et pour chaque ouvrier déclaré pointé dans le mois (d'après ses gains).</div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="nouvelleP = null">Annuler</button><button class="btn noir">Préparer</button></div>
      </form></div>

    <!-- Fiche employé -->
    <div v-if="ficheP" class="voile" @click.self="ficheP = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 760px; max-height: 92vh; overflow-y: auto" @submit.prevent="enregistrerP">
        <div class="entre"><h2>{{ ficheP.id ? 'Modifier la fiche' : 'Nouvel employé' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="ficheP = null"><Icone nom="fermer" /></button></div>
        <div class="formulaire">
          <label class="champ">Nom<input v-model="ficheP.nom" required maxlength="80"></label>
          <label class="champ">Prénom<input v-model="ficheP.prenom" maxlength="80"></label>
          <label class="champ">N° CIN<input v-model="ficheP.cin" maxlength="20"></label>
          <label class="champ">N° CNSS<input v-model="ficheP.num_cnss" maxlength="20"></label>
          <label class="champ">Fonction<input v-model="ficheP.fonction" maxlength="80" placeholder="Ex. comptable, conducteur de travaux, magasinier"></label>
          <label class="champ">Matricule<input v-model="ficheP.matricule" maxlength="20" placeholder="facultatif"></label>
          <label class="champ">Téléphone<input v-model="ficheP.telephone" maxlength="40"></label>
          <label class="champ">Contrat<select v-model="ficheP.type_contrat"><option value="cdi">CDI</option><option value="cdd">CDD</option><option value="anapec">ANAPEC (Idmaj)</option><option value="autre">Autre</option></select></label>
          <label class="champ">Date d'embauche<input v-model="ficheP.date_embauche" type="date" required></label>
          <label class="champ">Date de sortie<input v-model="ficheP.date_sortie" type="date"></label>
          <label class="champ">Situation familiale<select v-model="ficheP.situation"><option v-for="(l, k) in SITUATIONS" :key="k" :value="k">{{ l }}</option></select></label>
          <label class="champ">Personnes à charge (IR)<input v-model.number="ficheP.nb_charges" type="number" min="0" max="12"></label>
          <label class="champ">Affectation (budget)<select v-model="ficheP.chantier_id"><option value="">Frais généraux (siège)</option><option v-for="c in chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
          <label class="champ">Mode de paiement<select v-model="ficheP.mode_paiement"><option value="virement">Virement</option><option value="cheque">Chèque</option><option value="especes">Espèces</option></select></label>
          <template v-if="can('rh', 'montants')">
            <label class="champ">Salaire de base mensuel brut (Dhs)<input v-model="ficheP.salaire_base" type="number" min="0" step="0.01" required></label>
            <label class="champ">CIMR — taux salarial (%)<input v-model="ficheP.taux_cimr" type="number" min="0" max="20" step="0.01"></label>
            <label class="champ">Mutuelle — retenue mensuelle (Dhs)<input v-model="ficheP.mutuelle" type="number" min="0" step="0.01"></label>
            <div class="large"><div class="etiquette" style="margin-bottom: 6px">Primes et indemnités fixes (chaque mois)</div>
              <div v-for="(p, i) in ficheP.primes_fixes" :key="i" class="ligne" style="gap: 8px; margin-bottom: 6px; flex-wrap: wrap">
                <input v-model="p.libelle" class="filtre" placeholder="Ex. indemnité de transport" style="flex: 1; min-width: 160px"><input v-model="p.montant" class="filtre" type="number" min="0" step="0.01" placeholder="Montant" style="width: 120px">
                <label class="petit"><input v-model="p.imposable" type="checkbox"> imposable</label><button type="button" class="btn lien petit" @click="ficheP.primes_fixes.splice(i, 1)">Retirer</button></div>
              <button type="button" class="btn lien petit" style="padding-left: 0" @click="ficheP.primes_fixes.push({ libelle: '', montant: '', imposable: false })">+ Ajouter une prime ou indemnité</button></div>
          </template>
          <label class="champ large">Remarque<input v-model="ficheP.remarque" maxlength="1000"></label>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="ficheP = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form></div>

    <!-- Déclaration d'un ouvrier -->
    <div v-if="ficheO" class="voile" @click.self="ficheO = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 560px" @submit.prevent="enregistrerO">
        <div class="entre"><h2>{{ ficheO.nom }} {{ ficheO.prenom }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="ficheO = null"><Icone nom="fermer" /></button></div>
        <label class="ligne" style="gap: 8px"><input v-model="ficheO.declare_cnss" type="checkbox"> <b>Déclaré à la CNSS</b> (bulletin de paie mensuel)</label>
        <div class="formulaire">
          <label class="champ">N° CNSS<input v-model="ficheO.num_cnss" maxlength="20"></label>
          <label class="champ">Date d'embauche<input v-model="ficheO.date_embauche" type="date" :required="ficheO.declare_cnss"></label>
          <label class="champ">Situation familiale<select v-model="ficheO.situation"><option v-for="(l, k) in SITUATIONS" :key="k" :value="k">{{ l }}</option></select></label>
          <label class="champ">Personnes à charge (IR)<input v-model.number="ficheO.nb_charges" type="number" min="0" max="12"></label>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="ficheO = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form></div>

    <!-- Saisie d'un bulletin -->
    <div v-if="bul" class="voile" @click.self="bul = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 820px; max-height: 92vh; overflow-y: auto" @submit.prevent="enregistrerBulletin">
        <div class="entre"><h2>Bulletin — {{ bul.b.employe.nom }} {{ bul.b.employe.prenom }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="bul = null"><Icone nom="fermer" /></button></div>
        <div class="grille g2" style="gap: 18px">
          <div style="display: flex; flex-direction: column; gap: 10px">
            <div class="petit discret">{{ bul.b.ouvrier_id ? `Gains pointés du mois : ${dhs(bul.b.pointage.gains, 2)} (${bul.b.pointage.jours} j)` : `Jours payés d'après la présence : ${bul.b.pointage.jours} sur ${detail.parametres.jours_mois}` }}</div>
            <template v-if="!bul.b.ouvrier_id">
              <div class="grille g3" style="gap: 8px"><label class="champ">H. sup. 25 %<input v-model="bul.s.hs25" type="number" min="0" step="0.5"></label>
                <label class="champ">H. sup. 50 %<input v-model="bul.s.hs50" type="number" min="0" step="0.5"></label><label class="champ">H. sup. 100 %<input v-model="bul.s.hs100" type="number" min="0" step="0.5"></label></div>
              <label class="champ">Avance sur salaire à retenir<input v-model="bul.s.avance" type="number" min="0" step="0.01"></label></template>
            <div><div class="etiquette" style="margin-bottom: 6px">Primes et indemnités du mois</div>
              <div v-for="(p, i) in bul.s.primes" :key="i" class="ligne" style="gap: 6px; margin-bottom: 6px; flex-wrap: wrap">
                <input v-model="p.libelle" class="filtre" placeholder="Libellé" style="flex: 1; min-width: 120px"><input v-model="p.montant" class="filtre" type="number" min="0" step="0.01" style="width: 100px">
                <label class="petit"><input v-model="p.imposable" type="checkbox"> imposable</label><button type="button" class="btn lien petit" @click="bul.s.primes.splice(i, 1)">✕</button></div>
              <button type="button" class="btn lien petit" style="padding-left: 0" @click="bul.s.primes.push({ libelle: '', montant: '', imposable: true })">+ Ajouter</button></div>
            <label class="champ">Autre retenue (prêt…)<input v-model="bul.s.autres_retenues" type="number" min="0" step="0.01"></label>
            <label v-if="Number(bul.s.autres_retenues) > 0" class="champ">Motif<input v-model="bul.s.libelle_retenues" maxlength="80"></label>
          </div>
          <div class="carte" style="background: var(--fond); align-self: start">
            <div class="etiquette" style="margin-bottom: 8px">Aperçu du calcul</div>
            <div v-for="[l, v, neg] in lignesApercu" :key="l" class="entre petit" style="padding: 3px 0"><span>{{ l }}</span><b class="nb">{{ neg ? '− ' : '' }}{{ nombre(v) }}</b></div>
            <div class="entre" style="border-top: 2px solid var(--encre); margin-top: 6px; padding-top: 8px"><b>Net à payer</b><b class="nb" :style="{ color: apercu.net < 0 ? 'var(--rouge)' : '' }">{{ dhs(apercu.net, 2) }}</b></div>
            <div v-if="bul.b.ouvrier_id" class="petit discret" style="margin-top: 6px">{{ apercu.net - bul.b.pointage.gains >= 0 ? `À verser en plus des paies de chantier : ${dhs(apercu.net - bul.b.pointage.gains, 2)}` : `À retenir sur sa prochaine paie de chantier : ${dhs(bul.b.pointage.gains - apercu.net, 2)}` }}</div>
            <div class="entre petit discret" style="margin-top: 6px"><span>Coût total employeur</span><span class="nb">{{ nombre(apercu.cout_total) }}</span></div>
          </div>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="bul = null">Annuler</button><button class="btn noir">Enregistrer le bulletin</button></div>
      </form></div>

    <!-- Règlement au registre de caisse -->
    <div v-if="reg" class="voile" @click.self="reg = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 520px" @submit.prevent="enregistrerReglement">
        <div class="entre"><h2>Règlement au registre de caisse</h2><button type="button" class="btn rond" aria-label="Fermer" @click="reg = null"><Icone nom="fermer" /></button></div>
        <div class="formulaire">
          <label class="champ large">Libellé<input v-model="reg.libelle" required maxlength="200"></label>
          <label class="champ">Date<input v-model="reg.date_ecriture" type="date" required></label>
          <label class="champ">Montant (Dhs)<input v-model="reg.montant" type="number" min="0.01" step="0.01" :max="reg.max" required></label>
          <label class="champ">Mode<select v-model="reg.mode"><option v-for="(l, k) in MODES" :key="k" :value="k">{{ l }}</option></select></label>
          <label class="champ">{{ reg.mode === 'especes' ? 'N° de pièce' : 'N° de chèque / réf.' }}<input v-model="reg.reference" maxlength="60" placeholder="facultatif"></label>
        </div>
        <div class="petit discret">Reste dû : {{ dhs(reg.max, 2) }}. Enregistré en frais généraux, catégorie « Salaires du personnel et charges sociales » : la charge a déjà été comptée à la validation.</div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="reg = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form></div>
  </div>
</template>

<script setup>
// RH et paie : personnel, présence, ouvriers déclarés, paie mensuelle marocaine, règlements au registre de caisse.
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { api, qs } from '../api.js';
import { can, toast, notify, confirmDialog, state } from '../store.js';
import { dhs, jj, nombre, aujourdhui } from '../utils.js';
import { calculerBulletin } from '../paie-maroc.js';
import Icone from '../components/Icone.vue';
import BulletinImprime from '../components/BulletinImprime.vue';

const ONGLETS = { paies: 'Paies mensuelles', personnel: 'Personnel', presence: 'Présence', ouvriers: 'Ouvriers déclarés', parametres: 'Paramètres de paie' };
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const libPeriode = (d) => (d ? `${MOIS[Number(String(d).slice(5, 7)) - 1]} ${String(d).slice(0, 4)}` : '');
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const finMois = (d) => { const x = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.toISOString().slice(0, 10); };
const SITUATIONS = { celibataire: 'Célibataire', marie: 'Marié(e)', divorce: 'Divorcé(e)', veuf: 'Veuf / veuve' };
const MODES = { especes: 'Espèces', cheque: 'Chèque', virement: 'Virement', effet: 'Effet' };
const SIGLES = { present: '·', demi: '½', absent: 'A', conge: 'C', maladie: 'M', ferie: 'F' };
const CYCLE = ['present', 'absent', 'demi', 'conge', 'maladie', 'ferie'];
const CHAMPS = [
  ['Mois', [['jours_mois', 'Jours payés d\'un mois complet'], ['heures_mois', 'Heures légales mensuelles']]],
  ['CNSS / AMO — part salariale (%)', [['cnss_sal', 'CNSS prestations sociales'], ['amo_sal', 'AMO'], ['cnss_plafond', 'Plafond mensuel CNSS (Dhs)']]],
  ['Charges patronales (%)', [['af_pat', 'Allocations familiales'], ['ps_pat', 'Prestations sociales (plafonnées)'], ['amo_pat', 'AMO (dont solidarité)'], ['tfp_pat', 'Formation professionnelle']]],
  ['Frais professionnels', [['fp_seuil_annuel', 'Seuil annuel du taux bas (Dhs)'], ['fp_taux_bas', 'Taux bas (%)'], ['fp_plafond_bas_annuel', 'Plafond annuel taux bas'], ['fp_taux_haut', 'Taux haut (%)'], ['fp_plafond_haut_annuel', 'Plafond annuel taux haut']]],
  ['IR — charges de famille', [['famille_par_personne_annuel', 'Déduction par personne et par an'], ['famille_max_personnes', 'Nombre maximum de personnes']]],
  ['Heures supplémentaires — majorations (%)', [['hs_25', 'Jour ouvrable'], ['hs_50', 'Nuit / dépassement'], ['hs_100', 'Repos hebdomadaire']]],
];

const onglet = ref('paies'), paies = ref([]), personnel = ref([]), ouvriers = ref([]), chantiers = ref([]), params = ref(null), pf = ref({});
const paieId = ref(null), detail = ref(null), erreur = ref('');
const nouvelleP = ref(null), ficheP = ref(null), ficheO = ref(null), bul = ref(null), reg = ref(null);
const brouillon = computed(() => detail.value?.statut === 'brouillon');
// Répartition de la charge : ouvriers et personnel affecté → budget des chantiers ; le reste → frais généraux
const repartition = computed(() => {
  const bs = detail.value?.bulletins || [];
  const chantiers = bs.filter((b) => b.ouvrier_id || b.employe.chantier_id).reduce((t, b) => t + Number(b.charge), 0);
  return { chantiers, fg: bs.reduce((t, b) => t + Number(b.charge), 0) - chantiers };
});

async function charger() {
  [paies.value, personnel.value, ouvriers.value] = await Promise.all([api.get('/rh/paies').catch(() => []), api.get('/rh/personnel').catch(() => []), api.get('/rh/ouvriers').catch(() => [])]);
}
async function chargerParams() { params.value = await api.get('/rh/parametres'); pf.value = JSON.parse(JSON.stringify(params.value.valeurs)); }
async function ouvrir(id) { paieId.value = id; detail.value = null; detail.value = await api.get('/rh/paies/' + id).catch((e) => { notify(e.message); paieId.value = null; return null; }); }
const recharger = async () => { await charger(); if (paieId.value) await ouvrir(paieId.value); };
onMounted(async () => {
  chantiers.value = (await api.get('/chantiers').catch(() => [])).map((c) => ({ id: c.id, nom: c.nom }));
  await Promise.all([charger(), chargerParams()]);
  window.addEventListener('afterprint', finImpression);
});
onBeforeUnmount(() => window.removeEventListener('afterprint', finImpression));
watch(() => state.version, recharger);

// ---------------------------------------------------------------- Personnel
const vierge = () => ({ nom: '', prenom: '', cin: '', num_cnss: '', fonction: '', matricule: '', telephone: '', type_contrat: 'cdi', date_embauche: aujourdhui(), date_sortie: '', situation: 'celibataire',
  nb_charges: 0, chantier_id: '', mode_paiement: 'virement', salaire_base: '', taux_cimr: 0, mutuelle: 0, primes_fixes: [], remarque: '' });
async function enregistrerP() {
  erreur.value = '';
  try { const b = { ...ficheP.value, chantier_id: ficheP.value.chantier_id || null };
    if (b.id) await api.put('/rh/personnel/' + b.id, b); else await api.post('/rh/personnel', b);
    toast('Fiche enregistrée'); ficheP.value = null; await charger(); } catch (e) { erreur.value = e.message; }
}
async function supprimerP(e) {
  if (!(await confirmDialog(e.nb_bulletins ? `${e.nom} a déjà des bulletins : il sera archivé (sorti des effectifs), ses bulletins sont conservés.` : `Supprimer la fiche de ${e.nom} ${e.prenom || ''} ?`, e.nb_bulletins ? 'Archiver' : 'Supprimer'))) return;
  try { await api.del('/rh/personnel/' + e.id); await charger(); } catch (x) { notify(x.message); }
}
async function reintegrer(e) { try { await api.put('/rh/personnel/' + e.id, { actif: true, date_sortie: '' }); await charger(); } catch (x) { notify(x.message); } }
async function enregistrerO() {
  erreur.value = '';
  try { await api.put('/rh/ouvriers/' + ficheO.value.id, ficheO.value); ficheO.value = null; await charger(); } catch (e) { erreur.value = e.message; }
}

// ---------------------------------------------------------------- Présence
const moisPres = ref(aujourdhui().slice(0, 7)), pres = ref(null);
async function chargerPres() { pres.value = await api.get('/rh/presences?mois=' + moisPres.value).catch((e) => { notify(e.message); return null; }); }
watch([onglet, moisPres], () => { if (onglet.value === 'presence') chargerPres(); });
const joursMois = computed(() => {
  if (!pres.value) return [];
  const n = Number(pres.value.fin.slice(8, 10)), out = [];
  for (let i = 1; i <= n; i++) { const d = `${moisPres.value}-${String(i).padStart(2, '0')}`; out.push({ d, n: i, we: new Date(d + 'T00:00:00Z').getUTCDay() === 0 }); }
  return out;
});
const etatDe = (pid, d) => pres.value.presences.find((x) => x.personnel_id === pid && x.jour === d)?.etat || 'present';
function joursPayes(pid) {
  const l = pres.value.presences.filter((x) => x.personnel_id === pid);
  const jm = params.value?.valeurs.jours_mois || 26;
  return jm - l.filter((x) => ['absent', 'maladie'].includes(x.etat)).length - 0.5 * l.filter((x) => x.etat === 'demi').length;
}
async function basculer(pid, d) {
  if (pres.value.verrou || !can('rh', 'modifier')) return;
  const etat = CYCLE[(CYCLE.indexOf(etatDe(pid, d)) + 1) % CYCLE.length];
  try {
    await api.put('/rh/presences', { personnel_id: pid, jour: d, etat });
    const l = pres.value.presences.filter((x) => !(x.personnel_id === pid && x.jour === d));
    if (etat !== 'present') l.push({ personnel_id: pid, jour: d, etat });
    pres.value.presences = l;
  } catch (e) { notify(e.message); }
}

// ---------------------------------------------------------------- Paies
async function creerPaie() {
  erreur.value = '';
  try { const p = await api.post('/rh/paies', nouvelleP.value); nouvelleP.value = null; await charger(); await ouvrir(p.paie_id); } catch (e) { erreur.value = e.message; }
}
async function action(quoi, msg, label) {
  if (!(await confirmDialog(msg, label))) return;
  try { await api.post(`/rh/paies/${detail.value.paie_id}/${quoi}`); await recharger(); } catch (e) { notify(e.message); }
}
async function supprimerPaie() {
  if (!(await confirmDialog(`Supprimer la paie (en préparation) de ${libPeriode(detail.value.periode)} ?`, 'Supprimer'))) return;
  try { await api.del('/rh/paies/' + detail.value.paie_id); paieId.value = null; await charger(); } catch (e) { notify(e.message); }
}
async function retirer(b) {
  if (!(await confirmDialog(`Retirer ${b.employe.nom} de la paie de ce mois ?`, 'Retirer'))) return;
  try { await api.del('/rh/bulletins/' + b.id); await recharger(); } catch (e) { notify(e.message); }
}
function ouvrirBulletin(b) {
  erreur.value = '';
  const s = b.saisie || {};
  bul.value = { b, s: { hs25: s.hs25 || 0, hs50: s.hs50 || 0, hs100: s.hs100 || 0, primes: (s.primes || []).map((p) => ({ ...p })), avance: s.avance || 0, autres_retenues: s.autres_retenues || 0, libelle_retenues: s.libelle_retenues || '' } };
}
const apercu = computed(() => {
  if (!bul.value) return {};
  const b = bul.value.b, ouv = !!b.ouvrier_id;
  return calculerBulletin(b.employe, { ...bul.value.s, ...(ouv ? { jours: null, hs25: 0, hs50: 0, hs100: 0, avance: 0 } : { jours: b.pointage.jours }), fin_periode: finMois(detail.value.periode) }, detail.value.parametres);
});
const lignesApercu = computed(() => {
  const a = apercu.value; if (!a.brut && a.brut !== 0) return [];
  return [[bul.value.b.ouvrier_id ? 'Gains pointés' : `Salaire de base (${a.jours} j)`, a.salaire_base], a.montant_hs ? ['Heures supplémentaires', a.montant_hs] : null,
    a.prime_anciennete ? [`Ancienneté (${a.taux_anciennete} %)`, a.prime_anciennete] : null, a.primes_imposables ? ['Primes imposables', a.primes_imposables] : null,
    a.indemnites ? ['Indemnités non imposables', a.indemnites] : null, ['Salaire brut', a.brut], ['CNSS', a.cnss_sal, true], ['AMO', a.amo_sal, true],
    a.cimr_sal ? ['CIMR', a.cimr_sal, true] : null, a.mutuelle ? ['Mutuelle', a.mutuelle, true] : null, [`IR (net imposable ${nombre(a.sni)})`, a.ir, true],
    a.avance ? ['Avance', a.avance, true] : null, a.autres_retenues ? ['Autre retenue', a.autres_retenues, true] : null].filter(Boolean);
});
async function enregistrerBulletin() {
  erreur.value = '';
  try { await api.put('/rh/bulletins/' + bul.value.b.id, bul.value.s); bul.value = null; await recharger(); } catch (e) { erreur.value = e.message; }
}
function payer(poste, bulletinId, max, libelle) {
  erreur.value = '';
  reg.value = { poste, bulletinId, max, libelle, montant: max, date_ecriture: aujourdhui(), mode: poste === 'salaires' ? 'virement' : 'virement', reference: '' };
}
async function enregistrerReglement() {
  erreur.value = '';
  try {
    await api.post('/caisse', { sens: 'depense', date_ecriture: reg.value.date_ecriture, libelle: reg.value.libelle, montant: reg.value.montant, mode: reg.value.mode, reference: reg.value.reference,
      rh_paie_id: detail.value.paie_id, rh_poste: reg.value.poste, rh_bulletin_id: reg.value.bulletinId });
    toast('Règlement enregistré au registre de caisse'); reg.value = null; await recharger();
  } catch (e) { erreur.value = e.message; }
}
async function enregistrerParams() {
  try { await api.put('/rh/parametres', pf.value); await chargerParams(); toast('Paramètres de paie enregistrés'); } catch (e) { notify(e.message); }
}

// ---------------------------------------------------------------- Impression et export
const aImprimer = ref([]);
async function imprimer(list) { aImprimer.value = list; await nextTick(); window.print(); }
function finImpression() { aImprimer.value = []; }
function exporter() {
  const d = detail.value;
  const lignes = [['Salarié', 'Type', 'N° CNSS', 'Jours', 'Base', 'Heures sup.', 'Ancienneté', 'Primes', 'Brut', 'Brut imposable', 'CNSS', 'AMO', 'CIMR', 'Frais pro', 'Net imposable', 'IR', 'Retenues', 'Net', 'À verser', 'Charges patronales', 'Coût total', 'Charge']];
  for (const b of d.bulletins) { const c = b.calcul; lignes.push([`${b.employe.nom} ${b.employe.prenom || ''}`.trim(), b.ouvrier_id ? 'Ouvrier' : 'Personnel', b.employe.num_cnss || '', b.ouvrier_id ? b.pointage.jours : c.jours, c.salaire_base, c.montant_hs, c.prime_anciennete,
    c.primes_imposables + c.indemnites, c.brut, c.sbi, c.cnss_sal, c.amo_sal, c.cimr_sal, c.frais_pro, c.sni, c.ir, c.avance + c.autres_retenues + c.mutuelle, c.net, b.a_verser, c.charges_patronales, c.cout_total, b.charge]); }
  const csv = lignes.map((r) => r.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })); a.download = `etat-paie-${d.periode.slice(0, 7)}.csv`; a.click();
}
</script>

<style>
.rh-page .impression { display: none; }
.rh-page tr.cliquable { cursor: pointer; }
.rh-page tr.cliquable:hover td { background: var(--fond); }
.grille-pres th, .grille-pres td { padding: 6px 4px; text-align: center; font-size: 12px; }
.grille-pres th:first-child, .grille-pres td:first-child { text-align: left; padding-left: 12px; }
.grille-pres .we { background: #F1EEE7; }
.grille-pres .case { cursor: pointer; min-width: 24px; font-weight: 700; user-select: none; }
.grille-pres .case.verrou { cursor: default; }
.grille-pres .case.absent { background: var(--rouge-fond); color: var(--rouge-encre); }
.grille-pres .case.maladie { background: #FDE8D8; color: #9A3412; }
.grille-pres .case.demi { background: var(--or-fond); color: var(--or-encre); }
.grille-pres .case.conge, .grille-pres .case.ferie { background: var(--vert-fond); color: var(--vert-encre); }
@media print {
  .rh-page.en-impression > :not(.impression) { display: none !important; }
  .rh-page.en-impression .impression { display: block !important; }
}
</style>
