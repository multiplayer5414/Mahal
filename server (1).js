const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
// Ayarlar: oyunu buradan dengeleyebilirsin
const MIN=4,ROUND=120,MEET=120,MOVE=5,MAXR=6,DECAY=15,PERM=15,COOL=45; // PERM: 30 sn tamir edilmezse kalıcı hasar, COOL: aynı sisteme tekrar sabotaj bekleme (sn)
const ROOMS=['Oksijen','Motor','Enerji','İletişim','Güvenlik','Kontrol','Kamera'];
const POOL=[['Oksijen','Filtreyi temizle','filtre'],['Oksijen','Vanayı çevir','vana'],['Oksijen','CO2 ayarla','co2'],
['Motor','Yakıt ikmali','yakit'],['Motor','Pistonları senkronla','piston'],['Motor','Dişlileri eşle','disli'],
['Enerji','Kabloları bağla','kablo'],['Enerji','Sigorta değiştir','sigorta'],['Enerji','Şalterleri sırala','salter'],
['İletişim','Frekansı yakala','frek'],['İletişim','Mesajı çöz','mesaj'],['İletişim','Anteni hizala','anten'],
['Güvenlik','Kilidi aç','kilit'],['Güvenlik','Kimlik tara','kimlik'],['Güvenlik','Sensörü ayarla','lazer'],
['Kontrol','Rotayı doğrula','rota'],['Kontrol','Veriyi yedekle','veri'],['Kontrol','Hafıza testi','hafiza'],
['Kamera','Lensi sil','lens'],['Kamera','Açıyı ayarla','aci'],['Kamera','Diski boşalt','disk']];

const server=http.createServer((q,r)=>fs.readFile(path.join(__dirname,'public','index.html'),(e,d)=>{
  r.writeHead(e?500:200,{'Content-Type':'text/html; charset=utf-8'});r.end(e?'hata':d)}));
const wss=new WebSocketServer({server});
const games={},now=()=>Date.now(),rnd=n=>Math.floor(Math.random()*n);
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=rnd(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const uid=()=>Math.random().toString(36).slice(2,10);
const sendTo=(p,o)=>p.ws&&p.ws.readyState===1&&p.ws.send(JSON.stringify(o));
const crew=G=>G.players.filter(p=>p.alive&&p.role==='crew'),sabs=G=>G.players.filter(p=>p.alive&&p.role==='sab');
const log=(G,t)=>{G.logs.push(t);if(G.logs.length>20)G.logs.shift()};

function view(G,p){
  const real=G.tasks.filter(x=>!x.fake),done=real.filter(x=>x.done).length;
  return{t:'state',code:G.code,phase:G.phase,round:G.round,max:MAXR,min:MIN,
    rem:G.endsAt?Math.max(0,Math.ceil((G.endsAt-now())/1000)):0,host:G.host===p.id,sys:G.sys,cap:G.cap,
    prog:real.length?Math.round(100*done/real.length):0,note:G.note,win:G.win,why:G.why,
    alerts:G.alerts.map(a=>({id:a.id,room:a.room,cd:Math.max(0,Math.ceil((a.next-now())/1000))})),
    players:G.players.map(q=>({id:q.id,name:q.name,alive:q.alive,voted:q.id in G.votes,
      role:(G.phase==='end'||(p.role==='sab'&&q.role==='sab'))?q.role:undefined})),
    me:{id:p.id,role:p.role,alive:p.alive,energy:p.energy,loc:p.loc,to:p.to,
      eta:p.to?Math.max(0,Math.ceil((p.arriveAt-now())/1000)):0,
      tasks:G.tasks.filter(x=>x.owner===p.id).map(x=>({id:x.id,room:x.room,name:x.name,done:x.done}))}};
}
const broadcast=G=>G.players.forEach(p=>sendTo(p,view(G,p)));

function start(G){
  const ns=G.players.length>=9?2:1,ids=shuffle(G.players).slice(0,ns).map(p=>p.id);
  G.players.forEach(p=>{p.role=ids.includes(p.id)?'sab':'crew';p.alive=true;p.loc='Kontrol';p.to=null;p.task=null});
  G.tasks=[];let k=0;
  G.players.forEach(p=>shuffle(POOL).slice(0,10).forEach(([room,name,type])=>
    G.tasks.push({id:k++,room,name,type,owner:p.id,done:false,fake:p.role==='sab'})));
  G.sys={Oksijen:100,Motor:100,Enerji:100,İletişim:100};G.cap={...G.sys};G.last={};G.sab={};G.alerts=[];G.logs=[];G.round=0;G.note='';
  newRound(G);
}
function newRound(G){
  const d=G.meetAt?now()-G.meetAt:0;G.meetAt=0;G.alerts.forEach(a=>{a.next+=d});for(const r in G.sab)G.sab[r].at+=d;
  G.round++;G.phase='action';G.endsAt=now()+ROUND*1000;G.votes={};G.blackout=0;G.fake=null;
  G.players.forEach(p=>{p.energy=p.role==='sab'?6:5;p.task=null;p.to=null});
}
function win(G,w,why){G.phase='end';G.win=w;G.why=why;G.endsAt=0;return true}
function check(G){
  if(G.phase==='end'||G.phase==='lobby')return false;
  if(G.tasks.filter(x=>!x.fake).every(x=>x.done))return win(G,'crew','Tüm görevler tamamlandı.');
  if(Object.values(G.sys).some(v=>v<=0))return win(G,'sab','Bir gemi sistemi sıfıra indi.');
  if(!sabs(G).length)return win(G,'crew','Sabotajcı yakalandı.');
  if(crew(G).length<=sabs(G).length)return win(G,'sab','Mürettebat sayısı sabotajcıya eşitlendi.');
  return false;
}
function toMeeting(G){
  G.phase='meeting';G.meetAt=now();G.endsAt=now()+MEET*1000;G.votes={};G.note='';G.players.forEach(p=>{p.task=null;p.to=null});
}
function endMeeting(G){
  const c={};Object.values(G.votes).forEach(v=>c[v]=(c[v]||0)+1);
  const top=Object.entries(c).sort((a,b)=>b[1]-a[1]);
  const out=top.length&&top[0][0]!=='pas'&&(!top[1]||top[1][1]<top[0][1])?G.players.find(p=>p.id===top[0][0]):null;
  if(out){
    out.alive=false;G.note=out.name+(out.role==='sab'?' atıldı: sabotajcıydı!':' atıldı: sabotajcı değildi.');
    const cr=crew(G);let i=0;
    if(out.role==='crew'&&cr.length)G.tasks.filter(x=>x.owner===out.id&&!x.done).forEach(x=>{x.owner=cr[i++%cr.length].id});
  }else G.note='Kimse atılmadı.';
  if(check(G))return;
  if(G.round>=MAXR)return win(G,'sab',MAXR+'. round bitti, görevler tamamlanmadı.');
  newRound(G);
}

function act(G,p,m){
  const err=t=>sendTo(p,{t:'msg',text:t}),A=G.phase==='action',T=m.t;
  if(G.phase==='lobby'){if(T==='start'&&G.host===p.id&&G.players.length>=MIN)start(G);return}
  if(!p.alive||G.phase==='end')return;
  if(T==='vote'&&G.phase==='meeting'){
    if(m.v!=='pas'&&!G.players.some(q=>q.id===m.v&&q.alive))return;
    G.votes[p.id]=m.v;if(G.players.filter(q=>q.alive).every(q=>q.id in G.votes))endMeeting(G);return;
  }
  if(!A||p.to&&T!=='move')return;
  const cost=n=>p.energy>=n?(p.energy-=n,true):(err('Enerjin yetmiyor.'),false);
  const sab=p.role==='sab';
  if(T==='move'&&ROOMS.includes(m.room)&&m.room!==p.loc&&!p.to){p.to=m.room;p.arriveAt=now()+MOVE*1000;p.task=null}
  else if(T==='task'){
    const x=G.tasks.find(x=>x.id===m.id&&x.owner===p.id&&!x.done);
    if(!x||x.room!==p.loc)return err('Bu görevi burada yapamazsın.');
    if(G.sab[x.room])return err('Oda kilitli: önce arızayı gider.');
    if(!(x.fake||p.task===x.id)&&!cost(1))return;
    p.task=x.id;sendTo(p,{t:'go',type:x.type,name:x.name});
  }else if(T==='done'){
    const x=G.tasks.find(x=>x.id===p.task);if(!x)return;
    p.task=null;x.done=true;if(!x.fake)log(G,x.room+' odasında bir görev tamamlandı.');check(G);
  }else if(T==='repair'&&!sab){
    if(!G.alerts.some(a=>a.room===p.loc))return err('Bu odada alarm yok.');
    if(!cost(1))return;
    G.alerts=G.alerts.filter(a=>a.room!==p.loc);
    if(G.sab[p.loc]){delete G.sab[p.loc];G.sys[p.loc]=G.cap[p.loc];log(G,p.loc+' arızası giderildi.');err('Arıza giderildi.')}
    else err('Arıza bulunamadı. Alarm sahteydi.');
  }else if(T==='cam'){
    if(p.loc!=='Kamera')return err('Kamera odasında olmalısın.');
    if(now()<G.blackout)return sendTo(p,{t:'cam',off:true});
    if(!cost(2))return;
    const f=G.fake&&now()<G.fake.until?G.fake:null;
    sendTo(p,{t:'cam',list:G.players.filter(q=>q.alive).map(q=>({name:q.name,room:f&&f.id===q.id?f.room:q.to?'yolda':q.loc}))});
  }else if(T==='logs'){
    if(p.loc!=='Kontrol')return err('Kontrol merkezinde olmalısın.');
    if(cost(2))sendTo(p,{t:'logs',list:G.logs.slice(-3)});
  }else if(sab){
    const sysRoom=m.room in G.sys;
    if((T==='sabotage'||T==='heavy')&&p.loc in G.sys&&!G.sab[p.loc]){
      if(now()-(G.last[p.loc]||0)<COOL*1000)return err('Bu sistem az önce vuruldu, biraz bekle.');
      const k=T==='heavy'?2:1;if(!cost(k===2?4:2))return;
      G.last[p.loc]=now();G.sab[p.loc]={at:now(),k};G.sys[p.loc]=Math.max(0,G.sys[p.loc]-DECAY*k);
      G.alerts.push({id:uid(),room:p.loc,real:true,next:now()+(k===2?15000:30000),exp:Infinity});check(G);
    }else if(T==='sabotage'||T==='heavy')err('Burada sabotaj yapamazsın.');
    else if(T==='fakealarm'&&sysRoom&&cost(1))G.alerts.push({id:uid(),room:m.room,next:now()+(Math.random()<.5?15000:30000),exp:Infinity});
    else if(T==='fakelog'&&sysRoom&&cost(1))log(G,m.room+' arızası giderildi.');
    else if(T==='blackout'&&cost(2))G.blackout=now()+30000;
    else if(T==='fakeloc'&&ROOMS.includes(m.room)&&G.players.some(q=>q.id===m.target)&&cost(2))G.fake={id:m.target,room:m.room,until:now()+45000};
  }
}

setInterval(()=>{for(const G of Object.values(games)){
  const t=now();
  if(G.phase==='action'){
    G.players.forEach(p=>{if(p.to&&t>=p.arriveAt){p.loc=p.to;p.to=null}});
    G.alerts=G.alerts.filter(a=>a.exp>t);
    G.alerts.forEach(a=>{if(t>=a.next){a.next+=30000;const sb=a.real&&G.sab[a.room];if(sb){const r=a.room,k=sb.k;
      G.cap[r]=Math.max(0,G.cap[r]-PERM*k);G.sys[r]=Math.max(0,Math.min(G.cap[r],G.sys[r])-DECAY*k)}}});
    if(!check(G)&&t>=G.endsAt)toMeeting(G);
  }else if(G.phase==='meeting'&&t>=G.endsAt)endMeeting(G);
  broadcast(G);
}},1000);

wss.on('connection',ws=>{
  let G,p;
  const add=(name,host)=>{p={id:uid(),token:uid()+uid(),name:String(name||'Oyuncu').trim().slice(0,12)||'Oyuncu',ws,alive:true};
    G.players.push(p);if(host)G.host=p.id;ws.send(JSON.stringify({t:'me',token:p.token,code:G.code}))};
  ws.on('message',d=>{
    let m;try{m=JSON.parse(d)}catch{return}
    if(!p){
      if(m.t==='create'){
        let c;do{c=Array.from({length:4},()=>'ABCDEFGHJKLMNPRSTUVYZ'[rnd(21)]).join('')}while(games[c]);
        G=games[c]={code:c,players:[],host:null,phase:'lobby',round:0,endsAt:0,votes:{},sys:{},sab:{},alerts:[],logs:[],tasks:[],cap:{},last:{},blackout:0,fake:null,nextDecay:0,note:''};
        add(m.name,true);
      }else if(m.t==='join'){
        G=games[String(m.code||'').toUpperCase()];
        if(!G||G.phase!=='lobby'||G.players.length>=10){G=null;return ws.send(JSON.stringify({t:'msg',text:'Oda bulunamadı ya da dolu/başlamış.'}))}
        add(m.name);
      }else if(m.t==='rejoin'){
        G=games[m.code];p=G&&G.players.find(x=>x.token===m.token);
        if(!p){G=null;return ws.send(JSON.stringify({t:'reset'}))}
        p.ws=ws;
      }
      if(p)sendTo(p,view(G,p));return;
    }
    act(G,p,m);broadcast(G);
  });
  ws.on('close',()=>{if(p&&p.ws===ws)p.ws=null});
});
server.listen(process.env.PORT||3000);
