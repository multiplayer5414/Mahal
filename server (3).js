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

function viewS(G,p){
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
const view=(G,p)=>G.game==='yalan'&&G.phase==='y'?viewY(G,p):{...viewS(G,p),game:G.game,rounds:G.rounds,diff:G.diff,mode:G.mode};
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
  if(G.phase==='lobby'){
    if(G.host!==p.id)return;
    if(T==='setgame'&&['sabotaj','yalan'].includes(m.g))G.game=m.g;
    else if(T==='setrounds'&&m.n>=2&&m.n<=5)G.rounds=m.n;
    else if(T==='setmode'&&['evren','hikaye','kelime'].includes(m.m))G.mode=m.m;
    else if(T==='setdiff'&&(m.n===1||m.n===2))G.diff=m.n;
    else if(T==='start'){
      if(G.players.length<MIN)return err('En az '+MIN+' kişi gerekir.');
      if(G.game==='yalan'){if(G.players.length>8)return err('Bu oyun en fazla 8 kişi.');startY(G)}else start(G);
    }
    return;
  }
  if(T==='tolobby'&&G.host===p.id&&(G.phase==='end'||(G.phase==='y'&&G.y.phase==='final'))){toLobby(G);return}
  if(G.phase==='y')return actY(G,p,m,err);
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

// ===== Kim Yalan Söylüyor? =====
const EVENTS=[
{theme:'Uçak yolculuğu',text:'Geçen yıl {0} ayında {1} şehrine uçakla gittik. Uçuş {2} sürdü ve uçakta {3} ikram edildi. Yanımda oturan yolcu {4}. Uçuşun ortasında {5}.',slots:[
 {label:'Ay',v:'Temmuz',alt:['Şubat','Ekim'],acc:['temmuz']},
 {label:'Şehir',v:'İzmir',alt:['Antalya','Trabzon'],acc:['izmir']},
 {label:'Uçuş süresi',v:'1 saat 15 dakika',alt:['2 saat 40 dakika','50 dakika'],acc:['1 saat 15','1 saat 15 dakika','75 dakika','1:15','1.15']},
 {label:'İkram',v:'sandviç ve çay',alt:['kek ve meyve suyu','sadece su'],acc:['sandviç','sandvic']},
 {label:'Yan koltuktaki yolcu',v:'bütün uçuş boyunca uyudu',alt:['sürekli telefonla konuştu','bebeğini susturmaya çalıştı'],acc:['uyudu','uyku','uyuyordu']},
 {label:'Uçuş sırasındaki olay',v:'türbülans yüzünden kısa süre kemerler bağlandı',alt:['pilotun anonsu yanlış şehre selam verdi','bir yolcunun bavulu düştü'],acc:['türbülans','turbulans','kemer']}]},
{theme:'Düğün',text:'{0} günü bir arkadaşımızın düğününe gittik. Düğün {1} yapıldı ve orada {2} kişi vardı. Yemekte {3} servis edildi. Gelin ile damat ilk dansta {4} seçti. Gecenin sonunda {5}.',slots:[
 {label:'Gün',v:'Cumartesi',alt:['Pazar','Cuma'],acc:['cumartesi']},
 {label:'Mekan',v:'bir bahçede',alt:['bir otel salonunda','bir sahil restoranında'],acc:['bahçe','bahce']},
 {label:'Davetli sayısı',v:'yaklaşık 200',alt:['yaklaşık 80','yaklaşık 500'],acc:['200','iki yüz','yaklaşık 200']},
 {label:'Yemek',v:'etli pilav ve tavuk',alt:['kebap ve bulgur pilavı','balık ve salata'],acc:['pilav','tavuk','etli pilav']},
 {label:'İlk dans',v:'yavaş bir slow şarkı',alt:['hareketli bir halay şarkısı','eski bir Türk pop şarkısı'],acc:['slow','yavaş','yavas']},
 {label:'Gecenin sonu',v:'pasta kesilirken ışıklar bir anlığına gitti',alt:['gelinin buketi bir çocuğa denk geldi','müzik sistemi bozulunca herkes elle çalıp söyledi'],acc:['ışık','isik','elektrik']}]},
{theme:'Kamp',text:'{0} mevsiminde {1} bölgesinde {2} kişilik bir kamp yaptık. İlk akşam {3} pişirdik. Gece {4} yüzünden iyi uyuyamadık. Dönüş yolunda {5}.',slots:[
 {label:'Mevsim',v:'İlkbahar',alt:['Yaz','Sonbahar'],acc:['ilkbahar','bahar']},
 {label:'Yer',v:'Abant',alt:['Kaz Dağları','Kapadokya'],acc:['abant']},
 {label:'Kişi sayısı',v:'6',alt:['4','9'],acc:['6','altı','alti']},
 {label:'İlk akşam yemeği',v:'makarna',alt:['sucuklu yumurta','pilav'],acc:['makarna']},
 {label:'Uykuyu bozan şey',v:'yağan yağmur',alt:['esen sert rüzgar','uzaktan gelen kurt sesleri'],acc:['yağmur','yagmur']},
 {label:'Dönüş yolu',v:'arabanın lastiği patladı',alt:['yol kapalı olduğu için dolaştık','benzin bitti'],acc:['lastik','patla']}]}];
const E=EVENTS;
const STORIES=[
 {theme:'Uçak yolculuğu',text:'{0} ayında {1} şehrine uçakla gittik. Uçuş {2} sürdü. Yanımda oturan yolcu {3}.',slots:[E[0].slots[0],E[0].slots[1],E[0].slots[2],E[0].slots[4]]},
 {theme:'Düğün',text:'{0} günü bir arkadaşımızın düğününe gittik. Düğün {1} yapıldı ve yemekte {2} servis edildi. Gecenin sonunda {3}.',slots:[E[1].slots[0],E[1].slots[1],E[1].slots[3],E[1].slots[5]]},
 {theme:'Kamp',text:'{0} mevsiminde {1} bölgesinde kamp yaptık. İlk akşam {2} pişirdik. Dönüş yolunda {3}.',slots:[E[2].slots[0],E[2].slots[1],E[2].slots[3],E[2].slots[5]]}];
const EVRENLER=[
 {items:[['Star Wars','starwars','yıldız savaşları'],['Star Trek','startrek'],['Dune','çöl gezegeni'],['Matrix']]},
 {items:[['Yüzüklerin Efendisi','lord of the rings','lotr'],['Harry Potter','hogwarts'],['Game of Thrones','taht oyunları','got'],['Narnia','narnia günlükleri']]},
 {items:[['Marvel','avengers','yenilmezler'],['Batman','gotham','kara şövalye'],['X-Men','xmen'],['Sihirli Aile','incredibles']]},
 {items:[['Minecraft'],['Super Mario','mario'],['Zelda','legend of zelda'],['Pokémon','pokemon']]},
 {items:[['Breaking Bad'],['Peaky Blinders'],['Narcos'],['La Casa de Papel','money heist','kağıt ev']]},
 {items:[['Simpsonlar','simpsons','the simpsons'],['Rick and Morty','rick ve morty'],['Aile Adamı','family guy'],['South Park']]},
 {items:[['Karayip Korsanları','pirates of the caribbean','jack sparrow'],['Titanic'],['Moana','vaiana'],['Lost','kayıp']]},
 {items:[['Jurassic Park','jurassic world','dinozor parkı'],['Alien','yaratık'],['Godzilla'],['Stranger Things','garip şeyler']]}];
const KELIMELER=[
 {cat:'Meyve',items:[['elma'],['armut'],['şeftali'],['kiraz']]},{cat:'Hayvan',items:[['kedi'],['köpek'],['tavşan'],['hamster']]},
 {cat:'Meslek',items:[['doktor'],['hemşire'],['eczacı'],['diş hekimi']]},{cat:'Yemek',items:[['pizza'],['lahmacun'],['hamburger'],['döner']]},
 {cat:'Spor',items:[['futbol'],['basketbol'],['voleybol'],['hentbol']]},{cat:'Ülke',items:[['İtalya'],['İspanya'],['Yunanistan'],['Portekiz']]},
 {cat:'Eşya',items:[['telefon'],['tablet'],['bilgisayar'],['akıllı saat']]},{cat:'Mekan',items:[['sinema'],['tiyatro'],['konser salonu'],['müze']]}];
const pickItem=(src,Y)=>{const all=[];src.forEach((g,gi)=>g.items.forEach(it=>all.push([gi,it])));let pool=all.filter(x=>!Y.usedN.includes(x[1][0]));if(!pool.length){Y.usedN=[];pool=all}
  const[gi,t]=pool[rnd(pool.length)];Y.usedN.push(t[0]);return[src[gi],t,shuffle(src[gi].items.filter(x=>x[0]!==t[0]))[0]]};
const nrm=s=>String(s).toLocaleLowerCase('tr').replace(/ç/g,'c').replace(/ğ/g,'g').replace(/ı/g,'i').replace(/ö/g,'o').replace(/ş/g,'s').replace(/ü/g,'u').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const lev=(a,b)=>{const d=Array.from({length:a.length+1},(_,i)=>[i,...Array(b.length).fill(0)]);for(let j=1;j<=b.length;j++)d[0][j]=j;for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));return d[a.length][b.length]};
const okWord=(w,acc)=>{w=nrm(w);if(!w)return false;return acc.some(a=>{a=nrm(a);return w===a||w.split(' ').includes(a)||(a.length>=4&&w.includes(a))||(a.length>=5&&lev(w,a)<=(a.length>=9?2:1))})};
const fillT=(ev,vals)=>ev.text.replace(/\{(\d+)\}/g,(_,i)=>vals[+i]);
const addY=(Y,id,n)=>{Y.scores[id]=(Y.scores[id]||0)+n;Y.rd[id]=(Y.rd[id]||0)+n};
const thr=G=>Math.max(2,Math.ceil(G.players.filter(p=>p.alive).length/2));
function startY(G){
  G.phase='y';G.y={round:0,ev:[],usedN:[],oddUsed:[],scores:{},rd:{}};
  G.players.forEach(p=>{p.alive=true;G.y.scores[p.id]=0});newRoundY(G);
}
function newRoundY(G){
  const Y=G.y;Y.round++;const md=G.mode;
  let op=G.players.filter(p=>!Y.oddUsed.includes(p.id));if(!op.length){Y.oddUsed=[];op=G.players}
  Y.odd=op[rnd(op.length)].id;Y.oddUsed.push(Y.odd);
  if(md==='evren'){
    const[g,t,o]=pickItem(EVRENLER,Y);
    Y.event={theme:'Evren',text:'Bu turun evreni: {0}. Evrenin adını söylemeden, o evrendeymiş gibi soruları cevapla ve sor.',slots:[{label:'Evren',v:t[0],acc:t}],hint:'Senin evrenin farklı. Diğerlerinin hangi evrende olduğunu çözmeye çalış.'};
    Y.diff=[0];Y.oddVals=[o[0]];
  }else if(md==='kelime'){
    const[g,t,o]=pickItem(KELIMELER,Y);
    Y.event={theme:'Gizli kelime',text:'Kategori: '+g.cat+'. Kelimen: {0}. Kelimeyi söylemeden anlatmaya çalış.',slots:[{label:'Kelime',v:t[0],acc:t}],hint:'Senin kelimen farklı. Diğerlerinin hangi kelimeyi anlattığını çözmeye çalış.'};
    Y.diff=[0];Y.oddVals=[o[0]];
  }else{
    let pool=STORIES.map((_,i)=>i).filter(i=>!Y.ev.includes(i));if(!pool.length){Y.ev=[];pool=STORIES.map((_,i)=>i)}
    const ei=pool[rnd(pool.length)];Y.ev.push(ei);Y.event=STORIES[ei];
    Y.diff=shuffle(Y.event.slots.map((_,i)=>i)).slice(0,G.diff);
    Y.oddVals=Y.event.slots.map((s,i)=>Y.diff.includes(i)?s.alt[rnd(s.alt.length)]:s.v);
  }
  G.players.forEach(p=>{p.alive=true});
  Y.reports={};Y.cool={};Y.cd=null;Y.res=null;Y.note='';Y.rd={};Y.turnNo=1;Y.phase='read';Y.endsAt=now()+30000;Y.order=[];Y.idx=0;Y.answered=[];Y.target=null;
}
function startAsk(G){const Y=G.y;Y.phase='ask';Y.order=shuffle(G.players.filter(p=>p.alive).map(p=>p.id));Y.idx=0;Y.answered=[];Y.target=null;Y.turnEnds=now()+180000}
function nextTurn(G){
  const Y=G.y;do{Y.idx++}while(Y.idx<Y.order.length&&!G.players.find(p=>p.id===Y.order[Y.idx]).alive);
  Y.target=null;if(Y.idx>=Y.order.length){Y.phase='talk';Y.endsAt=now()+180000}else Y.turnEnds=now()+180000;
}
function endY(G,win,why,d){
  const Y=G.y;for(const k in d)addY(Y,k,d[k]);
  const o=G.players.find(p=>p.id===Y.odd);
  Y.res={win,why,odd:o.name,rd:{...Y.rd},diffs:Y.diff.map(i=>({label:Y.event.slots[i].label,truth:Y.event.slots[i].v,odd:Y.oddVals[i]}))};
  Y.phase='over';Y.cd=null;return true;
}
function reCheck(G,t){
  const Y=G.y,c={};for(const v in Y.reports)c[Y.reports[v].to]=(c[Y.reports[v].to]||0)+1;
  const hit=Object.keys(c).filter(k=>c[k]>=thr(G));
  if(hit.length===1){if(!Y.cd||Y.cd.target!==hit[0])Y.cd={target:hit[0],endsAt:t+30000}}else Y.cd=null;
}
function eject(G,tid){
  const Y=G.y,tp=G.players.find(p=>p.id===tid),d={};
  const voters=Object.entries(Y.reports).filter(([v,r])=>r.to===tid).sort((a,b)=>a[1].at-b[1].at).map(x=>x[0]);
  tp.alive=false;Y.cd=null;
  if(tid===Y.odd){
    voters.forEach((v,i)=>d[v]=[3,2,1][Math.min(i,2)]);
    G.players.filter(p=>p.id!==Y.odd&&p.alive&&!(p.id in d)).forEach(p=>d[p.id]=1);
    return endY(G,'crew',tp.name+' yakalandı.',d);
  }
  voters.forEach((v,i)=>addY(Y,v,-[3,2,1][Math.min(i,2)]));
  for(const v in Y.reports)if(v===tid||Y.reports[v].to===tid)delete Y.reports[v];
  Y.note=tp.name+' atıldı ama farklı kişi değildi.';
  if(Y.phase==='ask'&&Y.order[Y.idx]===tid)nextTurn(G);
  if(G.players.filter(q=>q.alive&&q.id!==Y.odd).length<=1)return endY(G,'odd','Yeterli dürüst oyuncu kalmadı.',{[Y.odd]:3});
}
function tickY(G,t){
  const Y=G.y;
  if(Y.phase==='read'){if(t>=Y.endsAt)startAsk(G);return}
  if(Y.phase!=='ask'&&Y.phase!=='talk')return;
  if(Y.phase==='ask'&&t>=Y.turnEnds)nextTurn(G);
  else if(Y.phase==='talk'&&t>=Y.endsAt){if(Y.turnNo===1){Y.turnNo=2;startAsk(G)}else{endY(G,'odd','Süre doldu, kimse yakalanmadı.',{[Y.odd]:3});return}}
  for(const v in Y.reports){const r=Y.reports[v];if(Object.values(Y.reports).filter(x=>x.to===r.to).length<2&&t-r.at>60000){Y.cool[v+':'+r.to]=t+30000;delete Y.reports[v]}}
  reCheck(G,t);if(Y.cd&&t>=Y.cd.endsAt)eject(G,Y.cd.target);
}
function actY(G,p,m,err){
  const Y=G.y,T=m.t,play=Y.phase==='ask'||Y.phase==='talk',alive=id=>G.players.some(q=>q.id===id&&q.alive);
  if(T==='ynextround'&&G.host===p.id&&Y.phase==='over'){if(Y.round<G.rounds)newRoundY(G);else Y.phase='final';return}
  if(!p.alive)return;
  if(T==='ytarget'&&Y.phase==='ask'&&Y.order[Y.idx]===p.id&&alive(m.id)&&m.id!==p.id){Y.target=m.id;if(!Y.answered.includes(m.id))Y.answered.push(m.id)}
  else if(T==='ynext'&&Y.phase==='ask'&&(Y.order[Y.idx]===p.id||G.host===p.id))nextTurn(G);
  else if(T==='ysus'&&play&&alive(m.id)&&m.id!==p.id){
    const r=Y.reports[p.id];if(r&&r.to===m.id)return;
    if((Y.cool[p.id+':'+m.id]||0)>now())return err('Bu kişiyi tekrar şüphelenmek için biraz bekle.');
    Y.reports[p.id]={to:m.id,at:now()};reCheck(G,now());
  }else if(T==='yunsus'&&play){const r=Y.reports[p.id];if(r){Y.cool[p.id+':'+r.to]=now()+30000;delete Y.reports[p.id];reCheck(G,now())}}
  else if(T==='yguess'&&p.id===Y.odd&&(play||Y.phase==='read')){
    const g=Array.isArray(m.g)?m.g:[],labs=Y.event.slots.map(s=>s.label);
    if(g.length!==Y.diff.length)return err('Tam '+Y.diff.length+' fark girmelisin.');
    if(new Set(g.map(x=>x.c)).size!==g.length)return err('Aynı kategoriyi iki kez seçemezsin.');
    const ok=g.every(x=>{const i=labs.indexOf(x.c);return i>=0&&Y.diff.includes(i)&&okWord(String(x.w||''),Y.event.slots[i].acc)});
    if(ok)endY(G,'odd','Bütün farkları doğru tahmin etti.',{[Y.odd]:3+Y.diff.length-1});
    else{const d={};G.players.filter(q=>q.id!==Y.odd).forEach(q=>d[q.id]=3);endY(G,'crew','Yanlış tahmin: farklı kişi kaybetti.',d)}
  }
}
function viewY(G,p){
  const Y=G.y,t=now(),ph=Y.phase,end=ph==='ask'?Y.turnEnds:Y.endsAt;
  return{t:'state',game:'yalan',code:G.code,phase:'y',yp:ph,round:Y.round,rounds:G.rounds,min:MIN,host:G.host===p.id,
    rem:(ph==='read'||ph==='ask'||ph==='talk')?Math.max(0,Math.ceil((end-t)/1000)):0,
    players:G.players.map(q=>({id:q.id,name:q.name,alive:q.alive,score:Y.scores[q.id]||0})),
    me:{id:p.id,alive:p.alive,odd:p.id===Y.odd,n:Y.diff.length,hint:Y.event.hint||(Y.diff.length>1?'Kartın farklı: '+Y.diff.length+' ayrıntı değişik. Hangileri olduğunu bilmiyorsun.':'Kartında 1 ayrıntı farklı. Hangisi olduğunu bilmiyorsun.'),theme:Y.event.theme,cats:Y.event.slots.map(s=>s.label),
      card:fillT(Y.event,p.id===Y.odd?Y.oddVals:Y.event.slots.map(s=>s.v))},
    asker:Y.order[Y.idx],target:Y.target,answered:Y.answered,turnNo:Y.turnNo,thr:thr(G),note:Y.note,res:Y.res,
    reports:Object.entries(Y.reports).map(([f,r])=>({from:f,to:r.to})),
    cd:Y.cd?{target:Y.cd.target,rem:Math.max(0,Math.ceil((Y.cd.endsAt-t)/1000))}:null};
}
function toLobby(G){
  G.phase='lobby';G.y=null;G.tasks=[];G.alerts=[];G.sab={};G.sys={};G.cap={};G.logs=[];G.win=undefined;
  G.players.forEach(p=>{p.role=undefined;p.alive=true;p.task=null;p.to=null;p.energy=0});
}

setInterval(()=>{for(const G of Object.values(games)){
  const t=now();
  if(G.phase==='y')tickY(G,t);
  else if(G.phase==='action'){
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
        G=games[c]={code:c,players:[],host:null,phase:'lobby',round:0,endsAt:0,votes:{},sys:{},sab:{},alerts:[],logs:[],tasks:[],cap:{},last:{},blackout:0,fake:null,nextDecay:0,note:'',game:'sabotaj',rounds:3,diff:1,mode:'evren',y:null};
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
