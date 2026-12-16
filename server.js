// Mini Planètes : serveur de salons (« univers »).
// Il ne fait tourner aucun monde : il présente les joueurs d'un même univers et fait suivre leurs messages.
// - Un univers = un nom + un mot de passe, 5 joueurs au maximum.
// - Celui qui le crée en est l'hôte (numéro 1) : c'est chez lui que l'univers est sauvegardé.
// - Si l'hôte s'en va, l'univers se ferme pour tout le monde.
//
// Messages (texte JSON) :
//   client -> serveur : {t:"creer", univers, mdp, nom, version} | {t:"rejoindre", univers, mdp, nom, version}
//                       {t:"msg", a: <numéro du destinataire, 0 = tous les autres>, d: {...}}
//   serveur -> client : {t:"bienvenue", id, hote, joueurs:[{id, nom}]} | {t:"erreur", texte}
//                       {t:"arrivee", id, nom} | {t:"depart", id} | {t:"ferme", texte}
//                       {t:"msg", de: <numéro>, d: {...}}

const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8765;
const MAX_PLAYERS = 5;
const VERSION = 1; // à augmenter quand le format des messages change

const rooms = new Map(); // nom (minuscules) -> {nom, mdp (haché), joueurs: Map(id -> {ws, nom}), prochain}

const hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };

const server = http.createServer((req, res) => {
  // Petite page pour vérifier que le serveur est en ligne (et le réveiller s'il dort)
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(`Mini Planètes : serveur en ligne. ${rooms.size} univers ouvert(s).\n`);
});
const wss = new WebSocketServer({ server, maxPayload: 1 << 20 });

wss.on("connection", (ws) => {
  ws.room = null;
  ws.id = 0;
  ws.alive = true;
  ws.on("pong", () => (ws.alive = true));

  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.t !== "string") return;

    if (m.t === "creer" || m.t === "rejoindre") {
      if (process.env.DEBUG) console.log(m.t, m.univers, [...rooms.keys()]);
      if (ws.room) return;
      if (m.version !== VERSION) return send(ws, { t: "erreur", texte: "Version du jeu différente : recharge la page." });
      const nomU = String(m.univers || "").trim().slice(0, 30);
      const nomJ = String(m.nom || "").trim().slice(0, 20) || "Explorateur";
      if (!nomU) return send(ws, { t: "erreur", texte: "Donne un nom à l'univers." });
      const key = nomU.toLowerCase();
      let room = rooms.get(key);
      if (m.t === "creer") {
        if (room) return send(ws, { t: "erreur", texte: "Un univers porte déjà ce nom. Choisis-en un autre, ou rejoins-le." });
        room = { nom: nomU, mdp: hash(m.mdp || ""), joueurs: new Map(), prochain: 1 };
        rooms.set(key, room);
      } else {
        if (!room) return send(ws, { t: "erreur", texte: "Aucun univers ouvert avec ce nom (son créateur doit être connecté)." });
        if (room.mdp !== hash(m.mdp || "")) return send(ws, { t: "erreur", texte: "Mauvais mot de passe." });
        if (room.joueurs.size >= MAX_PLAYERS) return send(ws, { t: "erreur", texte: "Cet univers est complet (5 joueurs)." });
      }
      const id = room.prochain++;
      const joueurs = [...room.joueurs].map(([pid, p]) => ({ id: pid, nom: p.nom }));
      room.joueurs.set(id, { ws, nom: nomJ });
      ws.room = room;
      ws.id = id;
      send(ws, { t: "bienvenue", id, hote: 1, univers: room.nom, joueurs });
      for (const [pid, p] of room.joueurs) if (pid !== id) send(p.ws, { t: "arrivee", id, nom: nomJ });
      return;
    }

    if (m.t === "msg" && ws.room) {
      const out = JSON.stringify({ t: "msg", de: ws.id, d: m.d });
      const to = m.a | 0;
      for (const [pid, p] of ws.room.joueurs) {
        if (pid === ws.id) continue;
        if (to === 0 || to === pid) if (p.ws.readyState === 1) p.ws.send(out);
      }
    }
  });

  ws.on("close", () => {
    const room = ws.room;
    if (!room) return;
    room.joueurs.delete(ws.id);
    if (ws.id === 1) {
      // L'hôte part : l'univers ferme (il vit chez lui)
      for (const [, p] of room.joueurs) { send(p.ws, { t: "ferme", texte: "Le créateur de l'univers s'est déconnecté." }); p.ws.room = null; p.ws.close(); }
      room.joueurs.clear();
    } else {
      for (const [, p] of room.joueurs) send(p.ws, { t: "depart", id: ws.id });
    }
    if (room.joueurs.size === 0) rooms.delete(room.nom.toLowerCase());
  });
});

// Repère les connexions mortes (onglet fermé brutalement...)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 20000);

server.listen(PORT, () => console.log(`Serveur Mini Planètes sur le port ${PORT}`));
