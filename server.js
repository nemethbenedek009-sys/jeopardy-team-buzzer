const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const QRCode = require("qrcode");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.json({ ok: true }));

const questions = [
  { category: "GENERAL KNOWLEDGE", items: [
    ["What is the largest ocean on Earth?", "The Pacific Ocean."],
    ["Which country has the most natural lakes?", "Canada."],
    ["What is the chemical symbol for gold?", "Au."],
    ["Which planet currently has the most confirmed moons?", "Saturn."],
    ["Which continent lies in all four hemispheres?", "Africa."]
  ]},
  { category: "MOVIES & TV", items: [
    ["What is the name of the coffee shop in Friends?", "Central Perk."],
    ["Who directed Pulp Fiction?", "Quentin Tarantino."],
    ["In Breaking Bad, what alias does Walter White use?", "Heisenberg."],
    ["Who played Jack in Titanic?", "Leonardo DiCaprio."],
    ["What is the name of the continent in Game of Thrones?", "Westeros."]
  ]},
  { category: "MUSIC", items: [
    ["Which band released Bohemian Rhapsody?", "Queen."],
    ["Who is known as the King of Pop?", "Michael Jackson."],
    ["Who released the album 1989?", "Taylor Swift."],
    ["What was Eminem's major-label debut album?", "The Slim Shady LP."],
    ["Which band performed Smells Like Teen Spirit?", "Nirvana."]
  ]},
  { category: "GAMING", items: [
    ["What is the name of Mario's brother?", "Luigi."],
    ["Which company created The Witcher games?", "CD Projekt Red."],
    ["What is the name of the hero in The Legend of Zelda?", "Link."],
    ["Which block material is used to build a Nether portal in Minecraft?", "Obsidian."],
    ["What is the world called in Elden Ring?", "The Lands Between."]
  ]},
  { category: "FOOD & DRINK", items: [
    ["Which country is credited with inventing modern pizza?", "Italy."],
    ["What is the main ingredient in traditional hummus?", "Chickpeas."],
    ["Which spice gives turmeric its yellow colour?", "Turmeric."],
    ["What is the most consumed beverage worldwide after water?", "Tea."],
    ["Which cheese is traditionally used in Greek salad?", "Feta."]
  ]},
  { category: "FRIENDS & INTERNET", items: [
    ["What does DM mean on social media?", "Direct message."],
    ["What does FOMO stand for?", "Fear of missing out."],
    ["What is the internet prank called when a link unexpectedly plays Never Gonna Give You Up?", "Rickrolling."],
    ["What does NPC stand for in gaming slang?", "Non-player character."],
    ["What is a message sent to everyone in a group chat commonly called?", "A group message."]
  ]}
].map(category => ({ ...category, values: [100, 200, 300, 400, 500] }));

const rooms = new Map();

function makeCode() {
  let code;
  do { code = String(Math.floor(100000 + Math.random() * 900000)); }
  while (rooms.has(code));
  return code;
}

function publicState(room) {
  return {
    code: room.code,
    teams: room.teams.map(team => ({
      id: team.id,
      name: team.name,
      score: team.score,
      connected: Boolean(team.socketId)
    })),
    question: room.question ? {
      category: room.question.category,
      value: room.question.value,
      prompt: room.question.prompt
    } : null,
    used: [...room.used],
    buzzerOpen: room.buzzerOpen,
    buzzedTeam: room.buzzedTeam,
    lockedOut: [...room.lockedOut],
    board: questions.map((category, ci) => ({
      category: category.category,
      values: category.values,
      used: category.values.map((_value, qi) => room.used.includes(ci + "-" + qi))
    }))
  };
}

function hostState(room) {
  const state = publicState(room);
  return {
    ...state,
    question: room.question ? { ...state.question, answer: room.answerShown ? room.question.answer : null } : null,
    answerShown: room.answerShown
  };
}

function emitRoom(room) {
  io.to(room.code).emit("state", publicState(room));
  if (room.hostId) io.to(room.hostId).emit("host:private-state", hostState(room));
}

function isHost(room, socket) {
  return room && room.hostId === socket.id;
}

io.on("connection", socket => {
  socket.on("host:create", async (_payload, callback) => {
    const code = makeCode();
    const room = {
      code, hostId: socket.id, hostToken: crypto.randomUUID(), teams: [], used: [], question: null,
      buzzerOpen: false, buzzedTeam: null, answerShown: false,
      lockedOut: [], status: "lobby"
    };
    rooms.set(code, room);
    socket.join(code);

    const headers = socket.handshake.headers;
    const host = headers["x-forwarded-host"] || headers.host || "localhost:3000";
    const protocol = headers["x-forwarded-proto"] || "http";
    const origin = (process.env.PUBLIC_URL || (protocol + "://" + host)).replace(/\/$/, "");
    const joinUrl = origin + "/?room=" + code;
    let qr = null;
    try { qr = await QRCode.toDataURL(joinUrl, { margin: 1, width: 280 }); } catch (error) {
      console.error("Could not generate QR code:", error.message);
    }
    callback?.({ ok: true, code, qr, joinUrl, hostToken: room.hostToken });
    emitRoom(room);
  });

  socket.on("host:resume", ({ code, hostToken }, callback) => {
    const room = rooms.get(String(code));
    if (!room || !hostToken || room.hostToken !== hostToken) return callback?.({ ok: false, error: "Host session not found or expired." });
    room.hostId = socket.id;
    socket.join(room.code);
    callback?.({ ok: true, state: hostState(room) });
    emitRoom(room);
  });

  socket.on("display:join", ({ code }, callback) => {
    const room = rooms.get(String(code));
    if (!room) return callback?.({ ok: false, error: "Game room not found. Check the room code on the host screen." });
    socket.data.displayRoom = room.code;
    socket.join(room.code);
    callback?.({ ok: true, state: publicState(room) });
  });

  socket.on("team:join", ({ code, name }, callback) => {
    const room = rooms.get(String(code));
    if (!room) return callback?.({ ok: false, error: "Room not found. Ask the host for a new QR code." });
    const cleanName = String(name || "").trim().slice(0, 24);
    if (!cleanName) return callback?.({ ok: false, error: "Enter a team name." });
    if (room.teams.some(team => team.name.toLowerCase() === cleanName.toLowerCase())) {
      return callback?.({ ok: false, error: "That team name is already taken." });
    }
    if (room.teams.length >= 4) return callback?.({ ok: false, error: "This room already has four teams." });

    const team = { id: crypto.randomUUID(), name: cleanName, score: 0, socketId: socket.id };
    room.teams.push(team);
    socket.data.room = room.code;
    socket.data.teamId = team.id;
    socket.join(room.code);
    callback?.({ ok: true, teamId: team.id, name: team.name });
    emitRoom(room);
  });

  socket.on("team:reconnect", ({ code, teamId }, callback) => {
    const room = rooms.get(String(code));
    const team = room?.teams.find(item => item.id === teamId);
    if (!team) return callback?.({ ok: false, error: "Team session not found. Please rejoin." });
    team.socketId = socket.id;
    socket.data.room = room.code;
    socket.data.teamId = team.id;
    socket.join(room.code);
    callback?.({ ok: true, name: team.name });
    emitRoom(room);
  });

  socket.on("host:select", ({ code, ci, qi }, callback) => {
    const room = rooms.get(String(code));
    if (!isHost(room, socket) || room.question) return;
    const category = questions[Number(ci)];
    const item = category?.items[Number(qi)];
    if (!item) return;
    const key = Number(ci) + "-" + Number(qi);
    if (room.used.includes(key)) return;
    room.question = {
      key,
      category: category.category,
      value: category.values[Number(qi)],
      prompt: item[0],
      answer: item[1]
    };
    room.buzzerOpen = false;
    room.buzzedTeam = null;
    room.answerShown = false;
    room.lockedOut = [];
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("host:buzzer", ({ code, open }, callback) => {
    const room = rooms.get(String(code));
    if (!isHost(room, socket) || !room.question) return;
    room.buzzerOpen = Boolean(open) && !room.buzzedTeam &&
      room.teams.some(team => team.socketId && !room.lockedOut.includes(team.id));
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("team:buzz", ({ code }, callback) => {
    const room = rooms.get(String(code));
    const team = room?.teams.find(item =>
      item.id === socket.data.teamId && item.socketId === socket.id
    );
    if (!room || !team || !room.question || !room.buzzerOpen ||
        room.buzzedTeam || room.lockedOut.includes(team.id)) {
      return callback?.({ ok: false });
    }
    room.buzzerOpen = false;
    room.buzzedTeam = team.id;
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("host:reveal", ({ code }, callback) => {
    const room = rooms.get(String(code));
    if (!isHost(room, socket) || !room.question) return;
    room.answerShown = true;
    room.buzzerOpen = false;
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("host:judge", ({ code, correct }, callback) => {
    const room = rooms.get(String(code));
    if (!isHost(room, socket) || !room.question || !room.buzzedTeam || !room.answerShown) return;
    const team = room.teams.find(item => item.id === room.buzzedTeam);
    if (team) team.score += correct ? room.question.value : -room.question.value;
    room.used.push(room.question.key);
    room.question = null;
    room.buzzerOpen = false;
    room.buzzedTeam = null;
    room.answerShown = false;
    room.lockedOut = [];
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("host:wrong", ({ code }, callback) => {
    const room = rooms.get(String(code));
    if (!isHost(room, socket) || !room.question || !room.buzzedTeam || !room.answerShown) return;
    const team = room.teams.find(item => item.id === room.buzzedTeam);
    if (team) {
      team.score -= room.question.value;
      room.lockedOut.push(team.id);
    }
    room.buzzedTeam = null;
    room.answerShown = false;
    room.buzzerOpen = room.teams.some(item => item.socketId && !room.lockedOut.includes(item.id));
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("host:skip", ({ code }, callback) => {
    const room = rooms.get(String(code));
    if (!isHost(room, socket) || !room.question) return;
    room.used.push(room.question.key);
    room.question = null;
    room.buzzerOpen = false;
    room.buzzedTeam = null;
    room.answerShown = false;
    room.lockedOut = [];
    emitRoom(room);
    callback?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const room = rooms.get(socket.data.room);
    const team = room?.teams.find(item => item.id === socket.data.teamId);
    if (team?.socketId === socket.id) {
      team.socketId = null;
      emitRoom(room);
    }
  });
});

server.listen(PORT, "0.0.0.0", () => console.log("Jeopardy Buzzer running on port " + PORT));
