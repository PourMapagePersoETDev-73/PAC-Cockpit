# Ecodan Cockpit — V1.1

Interface de suivi énergétique, diagnostic hydraulique et miroir **MELCloud Home** en **lecture seule** pour pompe à chaleur **Mitsubishi Ecodan Zubadan 14 kW** (ballon ECS 300 L, double zone radiateurs, tarif EDF Base / HP-HC / Tempo).

## Nouveautés V1.1

- **Miroir MELCloud Home revu** accessible directement depuis le menu latéral (*Vue générale*, *Graphique de confort*, *Températures internes*, *Énergie & COP*, *Signal Wi-Fi*, *Journal d’erreurs*).
- **Vue unifiée Zone 1 + Zone 2 + ECS** sur un seul écran avec température actuelle mise en avant et boutons `-` / `+` verrouillés en lecture seule.
- **Dissociation intelligente des zones** croisant statut MELCloud, ΔT départ/retour, activité du circulateur et hystérésis FTC.
- **Graphiques lisibles & interactifs** avec mode *Zoom Ambiance*, courbes activables et lecture précise au survol.
- **4 thèmes** : **Clair**, **Foncé**, **Bleu** et **Vert** (mémorisés localement).
- **Bouton MàJ (V1.1)** intégré dans l’en-tête pour vérifier les nouvelles versions sur votre dépôt GitHub (et appliquer `git pull` en installation locale).

## Installation & Démarrage

```bash
npm install
cp .env.example .env
npm run dev
```

Application accessible sur `http://localhost:3000`.

### Production

```bash
npm run build
npm start
```

## Pousser sur GitHub

```bash
git init
git add .
git commit -m "Ecodan Cockpit V1.1"
git branch -M main
git remote add origin https://github.com/VOTRE_COMPTE/ecodan-cockpit.git
git push -u origin main
```

Une fois poussé sur GitHub, renseignez `VOTRE_COMPTE/ecodan-cockpit` dans le bouton **MàJ** de l’application pour suivre vos futures mises à jour.

## GitHub Actions

Le workflow `.github/workflows/ci.yml` exécute automatiquement la vérification TypeScript (`npm run lint`) et le build Vite (`npm run build`) à chaque `push`, et active le bouton **Run workflow** (`workflow_dispatch`) dans l’onglet **Actions** de GitHub.

