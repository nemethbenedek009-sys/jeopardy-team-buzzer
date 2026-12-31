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
app.use(express.json({limit:"12mb"}));
app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req,res)=>res.json({ok:true}));

const defaultBank = {
 version:1,
 rounds:[
  {id:"round-1",name:"Jeopardy",categories:[
   ["GENERAL KNOWLEDGE",["What is the largest ocean on Earth?","Which country has the most natural lakes?","What is the chemical symbol for gold?","Which planet has the most confirmed moons?","Which continent lies in all four hemispheres?"],["The Pacific Ocean","Canada","Au","Saturn","Africa"]],
   ["MOVIES & TV",["What is the coffee shop in Friends?","Who directed Pulp Fiction?","What alias does Walter White use?","Who played Jack in Titanic?","What is the continent in Game of Thrones?"],["Central Perk","Quentin Tarantino","Heisenberg","Leonardo DiCaprio","Westeros"]],
   ["MUSIC",["Which band released Bohemian Rhapsody?","Who is the King of Pop?","Who released the album 1989?","What was Eminem's major-label debut album?","Which band performed Smells Like Teen Spirit?"],["Queen","Michael Jackson","Taylor Swift","The Slim Shady LP","Nirvana"]],
   ["GAMING",["What is Mario's brother called?","Which company created The Witcher games?","What is the hero in The Legend of Zelda called?","Which block builds a Nether portal?","What is the world called in Elden Ring?"],["Luigi","CD Projekt Red","Link","Obsidian","The Lands Between"]],
   ["FOOD & DRINK",["Which country is credited with inventing modern pizza?","What is the main ingredient in hummus?","Which spice gives turmeric its yellow colour?","What beverage is most consumed after water?","Which cheese is used in Greek salad?"],["Italy","Chickpeas","Turmeric","Tea","Feta"]],
   ["FRIENDS & INTERNET",["What does DM mean?","What does FOMO stand for?","What is the prank involving Never Gonna Give You Up called?","What does NPC stand for?","What is a message sent to everyone in a group chat called?"],["Direct message","Fear of missing out","Rickrolling","Non-player character","Group message"]]
  ].map((c)=>({name:c[0],questions:c[1].map((q,i)=>({value:(i+1)*100,question:q,answer:c[2][i],acceptedAnswers:[],notes:""}))}))},
  {id:"round-2",name:"Double Jeopardy",categories:Array.from({length:6},(_,i)=>({name:"ROUND 2 CATEGORY "+(i+1),questions:[200,400,600,800,1000].map(v=>({value:v,question:"",answer:"",acceptedAnswers:[],notes:""}))}))}
 ],
 finalJeopardy:{category:"",question:"",answer:"",acceptedAnswers:[]}
};
const rooms = new Map();
function makeCode(){let c;do{c=String(Math.floor(100000+Math.random()*900000));}while(rooms.has(c));return c;}
function validBank(b){
 if(!b||!Array.isArray(b.rounds)||b.rounds.length!==2) return false;
 return b.rounds.every((r)=>Array.isArray(r.categories)&&r.categories.length===6&&r.categories.every(c=>Array.isArray(c.questions)&&c.questions.length===5&&c.questions.every(q=>Number.isFinite(Number(q.value))&&typeof q.question==="string"&&typeof q.answer==="string")));
}
function publicState(r){
 const round=r.bank.rounds[r.roundIndex];
 return {code:r.code,teams:r.teams.map(t=>({id:t.id,name:t.name,score:t.score,connected:!!t.socketId,streak:t.streak})),
 roundIndex:r.roundIndex,roundName:round.name,board:round.categories.map((c,ci)=>({category:c.name,values:c.questions.map(q=>q.value),used:c.questions.map((q,qi)=>r.used.includes(r.roundIndex+"-"+ci+"-"+qi))})),
 question:r.question?{category:r.question.category,value:r.question.value,prompt:r.question.prompt,image:r.question.image||null}:null,
 feedback:r.feedback||null,
 buzzerOpen:r.buzzerOpen,buzzedTeam:r.buzzedTeam,lockedOut:[...r.lockedOut],
 miniGame:r.miniGame?{type:r.miniGame.type,teamName:r.teams.find(t=>t.id===r.miniGame.teamId)?.name,phase:r.miniGame.phase,publicData:r.miniGame.publicData||{}}:null,
 finalPhase:r.finalPhase||null,finalCategory:r.finalCategory||null,finalQuestion:r.finalQuestion?{prompt:r.finalQuestion.prompt}:null,finalAnswer:["reveal","complete"].includes(r.finalPhase)?r.finalQuestion?.answer:null,
 finalSubmissions:r.finalSubmissions? r.finalSubmissions.map(s=>({teamId:s.teamId,teamName:r.teams.find(t=>t.id===s.teamId)?.name,submitted:!!s.answerRevealed})):[]};
}
function hostState(r){
 const s=publicState(r);
 return {...s,question:r.question?{...s.question,answer:r.answerShown?r.question.answer:null}:null,answerShown:r.answerShown,
 miniGame:r.miniGame?{...s.miniGame,teamId:r.miniGame.teamId,answer:r.miniGame.answer,answers:r.miniGame.answers||[]}:null,
 finalQuestion:r.finalQuestion?{...s.finalQuestion,answer:["reveal","complete"].includes(r.finalPhase)?r.finalQuestion.answer:null}:null,
 finalSubmissions:(r.finalSubmissions||[]).map(x=>({...x,teamName:r.teams.find(t=>t.id===x.teamId)?.name}))};
}
function emitRoom(r){io.to(r.code).emit("state",publicState(r));if(r.hostId)io.to(r.hostId).emit("host:private-state",hostState(r));}
function isHost(r,s){return !!r&&((r.hostId===s.id)||(!!s.data.hostToken&&s.data.hostToken===r.hostToken));}
function closeQuestion(r){r.used.push(r.roundIndex+"-"+r.question.ci+"-"+r.question.qi);r.question=null;r.buzzerOpen=false;r.buzzedTeam=null;r.answerShown=false;r.lockedOut=[];}
function startMiniGame(r,team){
 const types=["wheel","lightning","mystery","double"];
 const type=types[Math.floor(Math.random()*types.length)];
 const lightning=[["Which planet is known as the Red Planet?","Mars"],["How many sides does a hexagon have?","Six"],["What is the capital of Japan?","Tokyo"],["Which gas do plants absorb?","Carbon dioxide"],["How many minutes are in two hours?","120"]];
 const publicData={teamName:team.name};
 if(type==="lightning")Object.assign(publicData,{questions:lightning.map(x=>x[0]),index:0,correct:0,seconds:30,deadline:Date.now()+30000});
 if(type==="double")Object.assign(publicData,{question:"What is the square root of 225?",wager:Math.min(200,Math.max(0,team.score))});
 if(type==="wheel")Object.assign(publicData,{spun:false});
 if(type==="mystery")Object.assign(publicData,{chosen:false});
 r.miniGame={type,teamId:team.id,phase:"playing",publicData,answer:type==="double"?"15":null,answers:type==="lightning"?lightning.map(x=>x[1]):[],delta:0};
 r.question=null;r.buzzerOpen=false;r.buzzedTeam=null;r.answerShown=false;r.lockedOut=[];
}
io.on("connection",socket=>{
 socket.on("host:create",async(payload={},cb)=>{
  const bank=validBank(payload.bank)?payload.bank:defaultBank;
  const code=makeCode(),r={code,hostId:socket.id,hostToken:crypto.randomUUID(),bank:JSON.parse(JSON.stringify(bank)),teams:[],used:[],roundIndex:0,question:null,buzzerOpen:false,buzzedTeam:null,answerShown:false,lockedOut:[],miniGame:null,finalPhase:null,finalSubmissions:[]};
  rooms.set(code,r);socket.data.hostToken=r.hostToken;socket.join(code);
  const h=socket.handshake.headers,host=h["x-forwarded-host"]||h.host||"localhost:3000",protocol=h["x-forwarded-proto"]||"http",origin=(process.env.PUBLIC_URL||(protocol+"://"+host)).replace(/\/$/,""),joinUrl=origin+"/?room="+code;
  let qr=null;try{qr=await QRCode.toDataURL(joinUrl,{margin:1,width:280});}catch(e){console.error(e.message);}
  cb?.({ok:true,code,qr,joinUrl,hostToken:r.hostToken});emitRoom(r);
 });
 socket.on("host:restart",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket))return cb?.({ok:false,error:"Host only."});r.used=[];r.roundIndex=0;r.question=null;r.buzzerOpen=false;r.buzzedTeam=null;r.answerShown=false;r.lockedOut=[];r.miniGame=null;r.finalPhase=null;r.finalCategory=null;r.finalQuestion=null;r.finalSubmissions=[];r.teams.forEach(t=>{t.score=0;t.streak=0;});emitRoom(r);cb?.({ok:true});});
 socket.on("host:quit",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket))return cb?.({ok:false,error:"Host only."});io.to(r.code).emit("room:ended");rooms.delete(r.code);cb?.({ok:true});});
 socket.on("host:bank:update",({code,bank},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket))return cb?.({ok:false,error:"Host only."});if(r.question||r.miniGame||r.finalPhase)return cb?.({ok:false,error:"Finish the current activity before changing the question bank."});if(!validBank(bank))return cb?.({ok:false,error:"Question bank needs two rounds, six categories and five questions per category."});r.bank=JSON.parse(JSON.stringify(bank));r.used=[];r.roundIndex=0;emitRoom(r);cb?.({ok:true});});
 socket.on("host:resume",({code,hostToken},cb)=>{const r=rooms.get(String(code));if(!r||!hostToken||r.hostToken!==hostToken)return cb?.({ok:false,error:"Host session not found or expired."});r.hostId=socket.id;socket.data.hostToken=r.hostToken;socket.join(r.code);cb?.({ok:true,state:hostState(r)});emitRoom(r);});
 socket.on("display:join",({code},cb)=>{const r=rooms.get(String(code));if(!r)return cb?.({ok:false,error:"Game room not found."});socket.join(r.code);cb?.({ok:true,state:publicState(r)});});
 socket.on("team:join",({code,name},cb)=>{const r=rooms.get(String(code));if(!r)return cb?.({ok:false,error:"Room not found."});const n=String(name||"").trim().slice(0,24);if(!n)return cb?.({ok:false,error:"Enter a team name."});if(r.teams.some(t=>t.name.toLowerCase()===n.toLowerCase()))return cb?.({ok:false,error:"That team name is already taken."});if(r.teams.length>=4)return cb?.({ok:false,error:"This room already has four teams."});const t={id:crypto.randomUUID(),name:n,score:0,streak:0,socketId:socket.id};r.teams.push(t);socket.data.room=r.code;socket.data.teamId=t.id;socket.join(r.code);cb?.({ok:true,teamId:t.id,name:t.name});emitRoom(r);});
 socket.on("team:reconnect",({code,teamId},cb)=>{const r=rooms.get(String(code)),t=r?.teams.find(x=>x.id===teamId);if(!t)return cb?.({ok:false,error:"Team session not found. Please rejoin."});t.socketId=socket.id;socket.data.room=r.code;socket.data.teamId=t.id;socket.join(r.code);cb?.({ok:true,name:t.name});emitRoom(r);});
 socket.on("host:select",({code,ci,qi},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||r.question||r.miniGame||r.finalPhase)return;const cat=r.bank.rounds[r.roundIndex].categories[Number(ci)],q=cat?.questions[Number(qi)];if(!q||(!q.question.trim()&&!q.image))return cb?.({ok:false,error:"This clue needs a question or an image."});const key=r.roundIndex+"-"+ci+"-"+qi;if(r.used.includes(key))return; r.feedback=null;r.question={ci:Number(ci),qi:Number(qi),category:cat.name,value:Number(q.value),prompt:q.question,answer:q.answer,image:q.image||null,acceptedAnswers:q.acceptedAnswers||[]};r.buzzerOpen=false;r.buzzedTeam=null;r.answerShown=false;r.lockedOut=[];emitRoom(r);cb?.({ok:true});});
 socket.on("host:buzzer",({code,open},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||!r.question)return;r.buzzerOpen=!!open&&!r.buzzedTeam&&r.teams.some(t=>t.socketId&&!r.lockedOut.includes(t.id));emitRoom(r);cb?.({ok:true});});
 socket.on("team:buzz",({code},cb)=>{const r=rooms.get(String(code)),t=r?.teams.find(x=>x.id===socket.data.teamId&&x.socketId===socket.id);if(!r||!t||!r.question||!r.buzzerOpen||r.buzzedTeam||r.lockedOut.includes(t.id))return cb?.({ok:false});r.buzzerOpen=false;r.buzzedTeam=t.id;r.feedback=null;emitRoom(r);cb?.({ok:true});});
 socket.on("host:reveal",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||!r.question)return;r.answerShown=true;r.buzzerOpen=false;emitRoom(r);cb?.({ok:true});});
 socket.on("host:judge",({code,correct},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||!r.question||!r.buzzedTeam||!r.answerShown)return;const t=r.teams.find(x=>x.id===r.buzzedTeam),value=r.question.value;if(t){if(correct){t.score+=value;t.streak++;r.feedback={result:"CORRECT",teamName:t.name,category:r.question.category,value,prompt:r.question.prompt};}else{t.score-=value;t.streak=0;}}closeQuestion(r);if(correct){const feedback=r.feedback;setTimeout(()=>{if(r.feedback===feedback){r.feedback=null;emitRoom(r);}},2600);}if(t&&correct&&t.streak>=3){t.streak=0;startMiniGame(r,t);}emitRoom(r);cb?.({ok:true,miniGame:!!r.miniGame});});
 socket.on("host:wrong",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||!r.question||!r.buzzedTeam||!r.answerShown)return;const t=r.teams.find(x=>x.id===r.buzzedTeam);if(t){t.score-=r.question.value;t.streak=0;r.lockedOut.push(t.id);r.feedback={result:"INCORRECT",teamName:t.name,category:r.question.category,value:r.question.value,prompt:r.question.prompt};}r.buzzedTeam=null;r.answerShown=false;r.buzzerOpen=r.teams.some(x=>x.socketId&&!r.lockedOut.includes(x.id));emitRoom(r);cb?.({ok:true});});
 socket.on("host:skip",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||!r.question)return;r.feedback=null;closeQuestion(r);emitRoom(r);cb?.({ok:true});});
 socket.on("host:next-round",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||r.question||r.miniGame||r.roundIndex!==0)return;r.roundIndex=1;emitRoom(r);cb?.({ok:true});});
 socket.on("host:minigame:action",({code,action,choice},cb)=>{
  const r=rooms.get(String(code));if(!isHost(r,socket)||!r.miniGame)return cb?.({ok:false});
  const m=r.miniGame;
  if(m.type==="wheel"&&action==="spin"&&!m.publicData.spun){
   const prizes=[{label:"+100 POINTS",delta:100},{label:"+200 POINTS",delta:200},{label:"+300 POINTS",delta:300},{label:"STEAL 100 POINTS",delta:100},{label:"NO BONUS",delta:0},{label:"-100 POINTS",delta:-100}];
   const p=prizes[Math.floor(Math.random()*prizes.length)];let label=p.label;if(label==="STEAL 100 POINTS"){const target=r.teams.filter(x=>x.id!==m.teamId).sort((a,b)=>b.score-a.score)[0];if(target){target.score-=100;label="STEAL 100 FROM "+target.name;}else label="BONUS +100 POINTS";}m.publicData={...m.publicData,spun:true,result:label};m.delta=p.delta;
  } else if(m.type==="mystery"&&action==="choose"&&!m.publicData.chosen){
   const prizes=[{label:"GOLD CHEST — +300",delta:300},{label:"EMPTY CHEST — 0",delta:0},{label:"TRICK CHEST — -100",delta:-100}];const p=prizes[Math.max(0,Math.min(2,Number(choice)||0))];m.publicData={...m.publicData,chosen:true,result:p.label};m.delta=p.delta;
  } else if(m.type==="double"&&action==="resolve"){
   const wager=m.publicData.wager;m.delta=choice==="correct"?wager:-wager;m.publicData={...m.publicData,resolved:true,result:choice==="correct"?"CORRECT — +"+wager:"INCORRECT — -"+wager};
  } else if(m.type==="lightning"&&action==="lightning:answer"&&m.publicData.index<5){
   if(Date.now()>m.publicData.deadline){m.publicData.finished=true;m.delta=m.publicData.correct*100;}
   else {const correct=choice==="correct";m.publicData.lastQuestion=m.publicData.questions[m.publicData.index];m.publicData.lastAnswer=m.answers[m.publicData.index];m.publicData.correct+=(correct?1:0);m.publicData.index++;m.publicData.lastResult=correct?"CORRECT":"INCORRECT";if(m.publicData.index>=5){m.publicData.finished=true;m.delta=m.publicData.correct*100;}}
  } else if(m.type==="lightning"&&action==="timeout"){m.publicData.finished=true;m.delta=m.publicData.correct*100;}
  else return cb?.({ok:false,error:"That action is not available."});
  emitRoom(r);cb?.({ok:true,delta:m.delta});
 });
 socket.on("host:minigame:finish",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket))return cb?.({ok:false,error:"Host session not found. Refresh the host page and reconnect."});if(!r.miniGame)return cb?.({ok:false,error:"There is no active mini-game."});const t=r.teams.find(x=>x.id===r.miniGame.teamId);const d=r.miniGame.publicData||{};if(!d.finished&&!d.resolved&&!d.spun&&!d.chosen)return cb?.({ok:false,error:"Complete the mini-game first."});if(t)t.score+=Number(r.miniGame.delta)||0;r.miniGame=null;emitRoom(r);cb?.({ok:true});});
 socket.on("host:final:start",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||r.roundIndex!==1||r.question||r.miniGame)return;r.finalPhase="wager";r.finalSubmissions=[];emitRoom(r);cb?.({ok:true});});
 socket.on("host:final:setup",({code,category,question,answer},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||r.finalPhase!=="wager")return;r.finalCategory=String(category||"Final Jeopardy");r.finalQuestion={prompt:String(question||""),answer:String(answer||"")};r.finalPhase="question";emitRoom(r);cb?.({ok:true});});
 socket.on("host:final:submit",({code,teamId,wager,answer},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||!["question","answers"].includes(r.finalPhase))return;const t=r.teams.find(x=>x.id===teamId);if(!t)return;const w=Math.max(0,Math.min(t.score,Math.round(Number(wager)||0)));const old=r.finalSubmissions.find(x=>x.teamId===teamId);const item={teamId,wager:w,answer:String(answer||""),answerRevealed:false};if(old)Object.assign(old,item);else r.finalSubmissions.push(item);emitRoom(r);cb?.({ok:true});});
 socket.on("host:final:reveal",({code},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||r.finalPhase!=="question")return;r.finalPhase="reveal";r.finalSubmissions.forEach(x=>x.answerRevealed=true);emitRoom(r);cb?.({ok:true});});
 socket.on("host:final:judge",({code,teamId,correct},cb)=>{const r=rooms.get(String(code));if(!isHost(r,socket)||r.finalPhase!=="reveal")return;const t=r.teams.find(x=>x.id===teamId),s=r.finalSubmissions.find(x=>x.teamId===teamId);if(t&&s){t.score+=correct?s.wager:-s.wager;s.judged=true;}if(r.finalSubmissions.every(x=>x.judged)){r.finalPhase="complete";emitRoom(r);}else emitRoom(r);cb?.({ok:true});});
 socket.on("disconnect",()=>{const r=rooms.get(socket.data.room),t=r?.teams.find(x=>x.id===socket.data.teamId);if(t?.socketId===socket.id){t.socketId=null;emitRoom(r);}});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Jeopardy Buzzer running on port "+PORT));
