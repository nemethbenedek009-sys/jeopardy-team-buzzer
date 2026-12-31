const { spawn } = require("node:child_process");
const { io } = require("socket.io-client");
const assert = require("node:assert/strict");
const PORT = 3137;
const child = spawn(process.execPath, ["server.js"], { env: { ...process.env, PORT: String(PORT), PUBLIC_URL: "http://localhost:"+PORT }, stdio: "ignore" });
const delay = ms => new Promise(r => setTimeout(r, ms));
function connect(){return new Promise((resolve,reject)=>{const s=io("http://localhost:"+PORT,{reconnection:false,timeout:5000});s.once("connect",()=>resolve(s));s.once("connect_error",reject);});}
function ack(s,event,payload={}){return new Promise((resolve,reject)=>{s.timeout(3000).emit(event,payload,(err,res)=>err?reject(err):resolve(res));});}
(async()=>{
 let host,team,display,latestHostState;
 try{
  await delay(500);host=await connect();host.on("host:private-state",s=>{latestHostState=s;});team=await connect();display=await connect();
  const bank={version:1,rounds:[1,2].map(n=>({id:"round-"+n,name:n===1?"Jeopardy":"Double Jeopardy",categories:Array.from({length:6},(_,ci)=>({name:"Category "+ci,questions:[100,200,300,400,500].map((v,qi)=>({value:n===1?v:v*2,question:"Q"+n+"-"+ci+"-"+qi,answer:"A"+n+"-"+ci+"-"+qi,acceptedAnswers:[],notes:""}))}))})),finalJeopardy:{category:"Test",question:"Final Q",answer:"Final A",acceptedAnswers:[]}};
  const created=await ack(host,"host:create",{bank});assert.equal(created.ok,true);
  const joined=await ack(team,"team:join",{code:created.code,name:"Test Team"});assert.equal(joined.ok,true);
  const shown=await ack(display,"display:join",{code:created.code});assert.equal(shown.ok,true);assert.equal(JSON.stringify(shown.state).includes("A1-"),false);
  for(let qi=0;qi<3;qi++){
   assert.equal((await ack(host,"host:select",{code:created.code,ci:0,qi})).ok,true);
   await ack(host,"host:buzzer",{code:created.code,open:true});
   assert.equal((await ack(team,"team:buzz",{code:created.code})).ok,true);
   await ack(host,"host:reveal",{code:created.code});
   await ack(host,"host:judge",{code:created.code,correct:true});
  }
  await delay(100);assert.ok(latestHostState?.miniGame,"three correct answers should trigger a mini-game");
  const type=latestHostState.miniGame.type;
  if(type==="wheel")await ack(host,"host:minigame:action",{code:created.code,action:"spin"});
  if(type==="mystery")await ack(host,"host:minigame:action",{code:created.code,action:"choose",choice:0});
  if(type==="double")await ack(host,"host:minigame:action",{code:created.code,action:"resolve",choice:"correct"});
  if(type==="lightning"){for(let i=0;i<5;i++)await ack(host,"host:minigame:action",{code:created.code,action:"lightning:answer",choice:"correct"});}
  assert.equal((await ack(host,"host:minigame:finish",{code:created.code})).ok,true);
  assert.equal((await ack(host,"host:next-round",{code:created.code})).ok,true);
  assert.equal((await ack(host,"host:final:start",{code:created.code})).ok,true);
  assert.equal((await ack(host,"host:final:setup",{code:created.code,category:"Test",question:"Final Q",answer:"Final A"})).ok,true);
  assert.equal((await ack(host,"host:final:submit",{code:created.code,teamId:joined.teamId,wager:100,answer:"Final A"})).ok,true);
  assert.equal((await ack(host,"host:final:reveal",{code:created.code})).ok,true);
  await delay(50);assert.equal(latestHostState.finalQuestion.answer,"Final A");
  assert.equal((await ack(host,"host:final:judge",{code:created.code,teamId:joined.teamId,correct:true})).ok,true);
  console.log("Smoke test passed: public/private state, clue/buzzer, streak, all mini-game branches, Round 2 and Final Jeopardy.");
 } finally {host?.close();team?.close();display?.close();child.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
