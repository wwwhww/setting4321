/* Shared Firebase backend. Only the public web-app configuration belongs in firebase-config.js. */
window.Angoff = (() => {
 const ROOT='angoffRoomsV2', keys=['c','b','a'];
 let db,sdk,uid,roomId,online=false,started=false;
 const connListeners=new Set();
 const err=e=>e?.message||String(e);
 const validId=id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id);
 const ref=p=>sdk.ref(db,p);
 const room=(p='')=>ref(ROOT+'/'+roomId+(p?'/'+p:''));
 const seatPath=(g,m)=>'ratings/g'+g+'/m'+m;
 const claimPath=(g,m)=>'claims/g'+g+'/m'+m;
 const validSeat=(g,m)=>Number.isInteger(g)&&g>=1&&g<=4&&Number.isInteger(m)&&m>=1&&m<=7;
 const validRound=r=>Number.isInteger(r)&&r>=1&&r<=3;
 const validQuestion=q=>Number.isInteger(q)&&q>=1&&q<=50;
 const validValue=v=>Number.isInteger(v)&&v>=0&&v<=100&&v%5===0;
 const full=rec=>!!rec&&keys.every(k=>validValue(rec[k]));
 const getRoomId=()=>new URLSearchParams(location.hash.slice(1)).get('room');
 const setRoomId=id=>{let u=new URL(location.href);u.hash='room='+id;history.replaceState(null,'',u)};
 async function init(){
  if(started)return uid;
  let c=window.FIREBASE_CONFIG||{};
  if(!c.apiKey||!c.databaseURL||!c.projectId||/YOUR_|REPLACE/i.test(c.apiKey+c.databaseURL+c.projectId)){
   throw Error('Firebase 연결 정보가 아직 설정되지 않았습니다. 설정 안내를 참고하세요.')
  }
  if(location.protocol==='file:')throw Error('직접 연 파일에서는 공동작업할 수 없습니다. GitHub Pages 주소로 접속하세요.');
  const base='https://www.gstatic.com/firebasejs/12.16.0/';
  const [app,auth,dbmod]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-database.js')]);
  const a=app.initializeApp(c);let au=auth.getAuth(a);
  await au.authStateReady();if(!au.currentUser)await auth.signInAnonymously(au);
  uid=au.currentUser?.uid;if(!uid)throw Error('익명 인증에 실패했습니다.');
  sdk=dbmod;db=sdk.getDatabase(a);
  sdk.onValue(ref('.info/connected'),s=>{online=s.val()===true;for(const cb of connListeners)cb(online)});
  started=true;return uid;
 }
 function onConnection(cb){connListeners.add(cb);cb(online);return()=>connListeners.delete(cb)}
 function onPath(p,cb,fail){return sdk.onValue(room(p),s=>cb(s.val()),fail)}
 async function open(id){
  if(!validId(id))throw Error('올바른 협의방 링크가 아닙니다.');
  roomId=id;const [owner,config]=await Promise.all([sdk.get(room('adminUid')),sdk.get(room('config'))]);
  if(!owner.exists()||!config.exists())throw Error('협의방이 없거나 연결할 수 없습니다.');
  return {owner:owner.val(),config:config.val(),id};
 }
 async function create(n=20){
  if(!online)throw Error('서버 연결 후 다시 시도하세요.');
  if(!validQuestion(n))throw Error('문항 수는 1~50개로 설정하세요.');
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
  roomId=id;
  await sdk.set(room(),{adminUid:uid,config:{g:4,m:7,n,round:1,item:1}});
  setRoomId(id);return open(id);
 }
 async function claim(g,m){
  if(!validSeat(g,m)||!online)throw Error('자리를 선택하고 연결을 확인하세요.');
  const snap=await sdk.get(room('claims')), all=snap.val()||{};
  for(let a=1;a<=4;a++)for(let b=1;b<=7;b++)if(all['g'+a]?.['m'+b]===uid&&!(a===g&&b===m))throw Error('이미 선택한 자리가 있습니다. 먼저 기존 자리를 해제하세요.');
  const tx=await sdk.runTransaction(room(claimPath(g,m)),v=>v===null||v===uid?uid:undefined,{applyLocally:false});
  if(!tx.committed)throw Error('이미 다른 위원이 사용 중인 자리입니다.');
  return {g,m};
 }
 async function release(g,m){
  if(!validSeat(g,m)||!online)throw Error('연결 후 다시 시도하세요.');
  return sdk.remove(room(claimPath(g,m)));
 }
 function watchMine(g,m,cb,fail){return onPath(seatPath(g,m),v=>{
  const rows={};for(let r=1;r<=3;r++)for(let q=1;q<=50;q++){
   const rec=v?.['r'+r]?.['q'+q];if(full(rec))rows['q'+q+'-r'+r+'-g'+g+'-m'+m]={q,r,g,m,c:rec.c,b:rec.b,a:rec.a}
  }cb(rows);
 },fail)}
 function clean(rec){if(!full(rec))throw Error('세 경계값을 모두 선택하세요.');return {c:rec.c,b:rec.b,a:rec.a}}
 async function save(g,m,r,q,vals){
  if(!validSeat(g,m)||!validRound(r)||!validQuestion(q))throw Error('잘못된 입력 위치입니다.');
  return sdk.set(room(seatPath(g,m)+'/r'+r+'/q'+q),clean(vals))
 }
 async function saveBatch(g,m,r,rows){
  if(!validSeat(g,m)||!validRound(r))throw Error('잘못된 입력 위치입니다.');
  const changes={};
  for(const [q,vals] of Object.entries(rows)){if(!validQuestion(+q))throw Error('잘못된 문항 번호입니다.');changes['r'+r+'/q'+q]=clean(vals)}
  if(Object.keys(changes).length)return sdk.update(room(seatPath(g,m)),changes);
 }
 async function setConfig(cfg){
  if(!online)throw Error('연결 후 다시 시도하세요.');
  if(!validRound(cfg.round)||!validQuestion(cfg.n)||!validQuestion(cfg.item)||cfg.item>cfg.n)throw Error('진행 정보를 확인하세요.');
  return sdk.set(room('config'),{g:4,m:7,n:cfg.n,round:cfg.round,item:cfg.item});
 }
 function flatten(raw){
  const records=[];
  for(let g=1;g<=4;g++)for(let m=1;m<=7;m++)for(let r=1;r<=3;r++)for(let q=1;q<=50;q++){
   const rec=raw?.['g'+g]?.['m'+m]?.['r'+r]?.['q'+q];
   if(full(rec))records.push({g,m,r,q,c:rec.c,b:rec.b,a:rec.a})
  }return records;
 }
 return {init,onConnection,onConfig:(cb,e)=>onPath('config',cb,e),onClaims:(cb,e)=>onPath('claims',cb,e),onRatings:(cb,e)=>onPath('ratings',v=>cb(flatten(v)),e),
  open,create,claim,release,watchMine,save,saveBatch,setConfig,clear:()=>sdk.remove(room('ratings')),
  roomId:()=>roomId,getRoomId,setRoomId,user:()=>uid,connected:()=>online,validId,validSeat,validRound,validQuestion,full,err,flatten};
})();
