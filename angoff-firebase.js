/* Firebase 공동작업 및 기준점수 계산: 기존 angoffRoomsV2 자료와 호환. */
window.Angoff = (() => {
 const ROOT='angoffRoomsV2', keys=['c','b','a'], MAX_G=10, MAX_M=20, MAX_TOTAL=90, MAX_QUESTIONS=30, LEGACY_MAX=50;
 let db,sdk,uid,roomId,online=false,started=false,currentConfig=null;
 const connListeners=new Set();
 const err=e=>e?.message||String(e);
 const validId=id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id);
 const ref=p=>sdk.ref(db,p);
 const room=(p='')=>ref(ROOT+'/'+roomId+(p?'/'+p:''));
 const seatPath=(g,m)=>'ratings/g'+g+'/m'+m;
 const claimPath=(g,m)=>'claims/g'+g+'/m'+m;
 const validSeat=(g,m)=>Number.isInteger(g)&&g>=1&&g<=MAX_G&&Number.isInteger(m)&&m>=1&&m<=MAX_M;
 const validRound=r=>Number.isInteger(r)&&r>=1&&r<=3;
 const validQuestion=q=>Number.isInteger(q)&&q>=1&&q<=LEGACY_MAX;
 const validValue=v=>Number.isInteger(v)&&v>=0&&v<=100&&v%5===0;
 const full=rec=>!!rec&&keys.every(k=>validValue(rec[k]));
 const ordered=rec=>rec.c>=rec.b&&rec.b>=rec.a;
 const isDummy=(c,q)=>c?.dummy?.['q'+q]===true;
 const dummyQuestions=c=>Array.from({length:c?.testN??c?.n??0},(_,i)=>i+1).filter(q=>isDummy(c,q));
 const scoredQuestions=c=>Array.from({length:c?.n??0},(_,i)=>i+1).filter(q=>!isDummy(c,q));
 const dummyMap=(n,qs)=>Object.fromEntries([...new Set(qs)].filter(q=>Number.isInteger(q)&&q>=1&&q<=n).sort((a,b)=>a-b).map(q=>['q'+q,true]));
 function normalized(c){
  if(!c)return null;
  const g=Math.max(1,Math.min(MAX_G,+c.g||4));
  const counts=Array.from({length:g},(_,i)=>{
   let value=c.sizes?.['g'+(i+1)]??c.m??7;
   return Math.max(1,Math.min(MAX_M,+value||1))
  });
  return {...c,g,m:Math.max(...counts),sizes:Object.fromEntries(counts.map((v,i)=>['g'+(i+1),v])),locked:c.locked===true,dummy:dummyMap(c.n,dummyQuestions(c))};
 }
 const countFor=(c,g)=>!c||g<1||g>c.g?0:(c.sizes?.['g'+g]??c.m??0);
 const counts=c=>Array.from({length:c.g},(_,i)=>countFor(c,i+1));
 const total=c=>counts(c).reduce((a,b)=>a+b,0);
 const active=(c,g,m)=>validSeat(g,m)&&!!c&&g<=c.g&&m<=countFor(c,g);
 const seats=c=>Array.from({length:c.g},(_,i)=>i+1).flatMap(g=>Array.from({length:countFor(c,g)},(_,i)=>({g,m:i+1})));
 function makeConfig(n,nums,round=1,item=1,locked=false,dummies=[],allowLegacy=false){
  if(!validQuestion(n)||(!allowLegacy&&n>MAX_QUESTIONS)||!validRound(round)||!validQuestion(item)||item>n)throw Error('새 문항 수는 1~30, 라운드는 1~3으로 설정하세요.');
  if(!Array.isArray(dummies)||dummies.some(q=>!Number.isInteger(q)||q<1||q>n))throw Error('더미 문항 번호를 확인하세요.');
  const dummy=dummyMap(n,dummies);
  if(Object.keys(dummy).length>=n)throw Error('평가 문항을 최소 1개 남겨 두세요.');
  if(!Array.isArray(nums)||nums.length<1||nums.length>MAX_G||nums.some(x=>!Number.isInteger(x)||x<1||x>MAX_M)||nums.reduce((a,b)=>a+b,0)>MAX_TOTAL)throw Error('모둠 1~10개, 모둠별 1~20명, 전체 90명 이하로 설정하세요.');
  const sizes=Object.fromEntries(nums.map((v,i)=>['g'+(i+1),v]));
  const activeSeats=Object.fromEntries(nums.map((v,i)=>['g'+(i+1),Object.fromEntries(Array.from({length:v},(_,j)=>['m'+(j+1),true]))]));
  return {g:nums.length,m:Math.max(...nums),n,round,item,sizes,seats:activeSeats,locked:!!locked,...(Object.keys(dummy).length?{dummy}:{})};
 }
 const getRoomId=()=>new URLSearchParams(location.hash.slice(1)).get('room');
 const setRoomId=id=>{let u=new URL(location.href);u.hash='room='+id;history.replaceState(null,'',u)};
 async function init(){
  if(started)return uid;
  let c=window.FIREBASE_CONFIG||{};
  if(!c.apiKey||!c.databaseURL||!c.projectId||/YOUR_|REPLACE/i.test(c.apiKey+c.databaseURL+c.projectId))throw Error('Firebase 연결 정보가 아직 설정되지 않았습니다.');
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
  currentConfig=normalized(config.val());
  return {owner:owner.val(),config:currentConfig,id};
 }
 async function create(n=20,nums=[7,7,7,7],dummies=[]){
  if(!online)throw Error('서버 연결 후 다시 시도하세요.');
  let config=makeConfig(n,nums,1,1,false,dummies);
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
  roomId=id;await sdk.set(room(),{adminUid:uid,config});
  setRoomId(id);return open(id);
 }
 async function claim(g,m){
  if(!online||!active(currentConfig,g,m)||currentConfig?.locked)throw Error('현재 선택 가능한 자리인지 확인하세요.');
  const snap=await sdk.get(room('claims')), all=snap.val()||{};
  for(let a=1;a<=MAX_G;a++)for(let b=1;b<=MAX_M;b++)if(all['g'+a]?.['m'+b]===uid&&!(a===g&&b===m)){
   if(active(currentConfig,a,b))throw Error('이미 선택한 자리가 있습니다. 먼저 기존 자리를 해제하세요.');
   await sdk.remove(room(claimPath(a,b)));
  }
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
 function validateInput(g,m,r,q){
  if(!active(currentConfig,g,m)||!validRound(r)||!validQuestion(q)||q>currentConfig.n||currentConfig.locked||isDummy(currentConfig,q))throw Error('현재 입력할 수 없는 문항 또는 자리입니다.');
 }
 async function save(g,m,r,q,vals){
  validateInput(g,m,r,q);
  return sdk.set(room(seatPath(g,m)+'/r'+r+'/q'+q),clean(vals))
 }
 async function saveBatch(g,m,r,rows){
  const changes={};
  for(const [q,vals] of Object.entries(rows)){validateInput(g,m,r,+q);changes['r'+r+'/q'+q]=clean(vals)}
  if(Object.keys(changes).length)return sdk.update(room(seatPath(g,m)),changes);
 }
 async function setConfig(cfg){
  if(!online||currentConfig?.locked)throw Error('현재 설정을 변경할 수 없습니다.');
  const next=makeConfig(cfg.n,Array.from({length:cfg.g},(_,i)=>+cfg.sizes['g'+(i+1)]),cfg.round,cfg.item,false,dummyQuestions(cfg),cfg.n>MAX_QUESTIONS&&cfg.n===currentConfig?.n);
  await sdk.set(room('config'),next);currentConfig=next;return next;
 }
 function flatten(raw){
  const records=[];
  for(let g=1;g<=MAX_G;g++)for(let m=1;m<=MAX_M;m++)for(let r=1;r<=3;r++)for(let q=1;q<=50;q++){
   const rec=raw?.['g'+g]?.['m'+m]?.['r'+r]?.['q'+q];
   if(full(rec))records.push({g,m,r,q,c:rec.c,b:rec.b,a:rec.a})
  }return records;
 }
 const applicable=(records,cfg)=>records.filter(x=>x.q<=cfg.n&&!isDummy(cfg,x.q)&&active(cfg,x.g,x.m));
 const median=xs=>{const a=[...xs].sort((x,y)=>x-y);return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null};
 const mean=xs=>xs.length?xs.reduce((s,v)=>s+v,0)/xs.length:null;
 // 새 컷은 문항별 산술평균을 합산. 기존 v와 cuts는 중앙값 기준 호환 데이터로 보존.
 function scoreSummary(x){
  const per=x.per||[],legacy=per.length>0&&!per.every(p=>p.mean&&keys.every(k=>Object.prototype.hasOwnProperty.call(p.mean,k)));
  const itemValues=per.map(p=>({q:p.q,n:p.n,values:legacy?p.v:p.mean}));
  const answered=itemValues.filter(p=>keys.every(k=>Number.isFinite(p.values?.[k])));
  const covered=answered.length;
  const sums=Object.fromEntries(keys.map(k=>[k,covered?answered.reduce((sum,p)=>sum+p.values[k],0):null]));
  const subtotal=Object.fromEntries(keys.map(k=>[k,covered?sums[k]/100:null]));
  const percent=Object.fromEntries(keys.map(k=>[k,covered?sums[k]/covered:null]));
  const points=Object.fromEntries(keys.map(k=>[k,covered===x.n&&covered>0?subtotal[k]:null]));
  return {legacy,covered,percent,points,subtotal,itemValues};
 }
 function summarize(records,cfg,round){
  const applicableRows=applicable(records,cfg).filter(x=>x.r===round);
  const qs=scoredQuestions(cfg),n=qs.length,t=total(cfg),expected=n*t,byItem=new Map();
  for(const q of qs)byItem.set(q,[]);
  for(const rec of applicableRows)byItem.get(rec.q).push(rec);
  const per=qs.map(q=>{const rows=byItem.get(q);return {q,n:rows.length,v:Object.fromEntries(keys.map(k=>[k,median(rows.map(x=>x[k]))])),mean:Object.fromEntries(keys.map(k=>[k,mean(rows.map(x=>x[k]))]))}});
  const cuts=Object.fromEntries(keys.map(k=>{const v=per.map(x=>x.v[k]).filter(v=>v!==null);return [k,v.length?v.reduce((a,b)=>a+b,0)/v.length:null]}));
  const invalid=applicableRows.filter(x=>!ordered(x));
  return {round,n,testN:cfg.n,dummy:dummyMap(cfg.n,dummyQuestions(cfg)),total:t,expected,done:applicableRows.length,complete:n>0&&applicableRows.length===expected&&per.every(x=>x.n===t),cuts,per,invalid};
 }
 async function finalize(round){
  if(!online||!validRound(round))throw Error('연결 상태와 최종 라운드를 확인하세요.');
  const tx=await sdk.runTransaction(room('config/locked'),v=>v===true?undefined:true,{applyLocally:false});
  if(!tx.committed)throw Error('이미 확정되었거나 입력이 잠겨 있습니다.');
  try{
   const cfg=normalized((await sdk.get(room('config'))).val());
   const records=flatten((await sdk.get(room('ratings'))).val());const result=summarize(records,cfg,round);
   if(!result.complete)throw Error('선택한 라운드의 전체 평가 문항과 위원 응답이 아직 완료되지 않았습니다.');
   if(result.invalid.length)throw Error('수준 경계 순서가 맞지 않는 판정 '+result.invalid.length+'건을 먼저 확인해 주세요.');
   // per[].mean에는 새 기준점수용 문항별 산술평균을 확정 시점에 저장합니다.
   const final={round,n:result.n,testN:result.testN,...(Object.keys(result.dummy).length?{dummy:result.dummy}:{}),total:result.total,expected:result.expected,cuts:result.cuts,per:result.per,sizes:cfg.sizes,method:'item-median-mean',at:Date.now()};
   await sdk.set(room('final'),final);return final;
  }catch(e){try{await sdk.set(room('config/locked'),false)}catch(unlockError){}throw e}
 }
 async function reopen(){
  if(!online)throw Error('연결 후 다시 시도하세요.');
  // 원자적으로 확정 기록을 해제하고 입력 잠금을 해제합니다.
  return sdk.update(room(),{final:null,'config/locked':false});
 }
 return {init,onConnection,onConfig:(cb,e)=>onPath('config',v=>{currentConfig=normalized(v);cb(currentConfig)},e),onClaims:(cb,e)=>onPath('claims',cb,e),onRatings:(cb,e)=>onPath('ratings',v=>cb(flatten(v)),e),onFinal:(cb,e)=>onPath('final',cb,e),
  open,create,claim,release,watchMine,save,saveBatch,setConfig,finalize,reopen,summarize,scoreSummary,applicable,makeConfig,normalized,counts,total,countFor,active,seats,ordered,clear:()=>sdk.remove(room('ratings')),
  roomId:()=>roomId,getRoomId,setRoomId,user:()=>uid,connected:()=>online,validId,validSeat,validRound,validQuestion,full,err,flatten,isDummy,dummyQuestions,scoredQuestions,MAX_G,MAX_M,MAX_TOTAL,MAX_QUESTIONS};
})();
