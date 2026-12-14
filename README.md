# PAC Cockpit — V1.1

Application unifiée de suivi énergétique, diagnostic hydraulique et miroir **MELCloud Home** (lecture seule) pour pompe à chaleur **Mitsubishi Ecodan Zubadan 14 kW** (ballon ECS 300 L, double zone radiateurs, tarif EDF Base / HP-HC / Tempo).

## Fonctionnalités principales (V1.1)

- **Tableau de bord unifié** : vue d’ensemble croisant les indicateurs clés du **Cockpit Ecodan**, du **Suivi PAC & Économies N-1** et du **Miroir MELCloud**.
- **Cockpit Ecodan** : temps réel, statistiques par zone (Z1 / Z2 / ECS), loi d’eau, simulateur de scénarios et tarif EDF (avec détection automatique de J-1 via MELCloud).
- **Suivi PAC & Économies N-1** : saisie journalière, comparaison réelle avec l’historique N-1, passerelle **Enedis Linky** (Conso API / MyElectricalData) avec étalonnage automatique du tarif TTC, export/synchronisation avec votre fichier Excel local (`.xlsx`) et sauvegarde cloud **Google Firebase Firestore** (incluant coffre-fort **AES-256-GCM** pour votre jeton Enedis).
- **Miroir MELCloud Home (lecture seule)** : vue générale, graphique de confort, températures internes, énergie & COP, signal Wi-Fi et journal d’erreurs.
- **Partage rapide & QR Codes** : génération de liens et QR codes **Version Light** (tableau de bord smartphone) et **Version Complète**, en lecture seule.
- **4 thèmes** : **Clair**, **Foncé**, **Bleu** et **Vert** + bouton **MàJ (V1.1)** relié à GitHub.

## Installation & Démarrage local

Nécessite **Node.js 22+**.

```bash
npm install --legacy-peer-deps
cp .env.example .env
npm run dev
```

Application accessible sur `http://localhost:3000`.

### Mode Production (serveur complet Node.js)

```bash
npm run build
npm start
```

> Le serveur Node.js (`server.ts`, port `3000` ou variable `PORT`) est indispensable pour le relais **MELCloud Home en direct** et le **partage QR temps réel**.

## Déposer sur GitHub

```bash
git init
git add .
git commit -m "PAC Cockpit V1.1"
git branch -M main
git remote add origin https://github.com/VOTRE_COMPTE/ecodan-cockpit.git
git push -u origin main
```

Le fichier `.gitignore` exclut automatiquement `.env*`, `node_modules/`, `dist/`, `.aistudio/` et les archives temporaires.

Une fois le dépôt créé, renseignez `VOTRE_COMPTE/ecodan-cockpit` dans le bouton **MàJ** de l’application pour suivre vos futures versions.

## Déploiement

### Option 1 — Hébergement complet (recommandé pour MELCloud live)
Déployez sur **AI Studio (Share / Deploy)** ou tout hébergeur Node.js (**Render**, **Railway**, **Fly.io**, **VPS**) avec :
- Build command : `npm install --legacy-peer-deps && npm run build`
- Start command : `npm start`
- Variables d’environnement : `NODE_ENV=production` (et optionnellement vos variables `.env`).

### Option 2 — GitHub Pages (statique, automatique)
Le workflow `.github/workflows/ci.yml` vérifie TypeScript (`npm run lint`), les règles Firestore (`npx eslint firestore.rules`), compile Vite et déploie automatiquement sur **GitHub Pages** à chaque `push` sur `main` (activez **Settings → Pages → Source: GitHub Actions** dans votre dépôt GitHub).

> **Note importante — Firebase Auth :** si vous déployez en dehors d’AI Studio (ex. `https://VOTRE_COMPTE.github.io/ecodan-cockpit/` ou un domaine Render/Railway), ajoutez ce domaine dans **Firebase Console → Authentication → Settings → Authorized domains** pour autoriser la connexion Google.
