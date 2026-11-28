'use strict';
const $=id=>document.getElementById(id);
const eur=n=>(Math.round(n*100)/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR',minimumFractionDigits:Number.isInteger(Math.round(n*100)/100)?0:2});
function h(tag,props,...kids){
  const el=document.createElement(tag);
  for(const [k,v] of Object.entries(props||{})){
    if(k.startsWith('on'))el[k]=v; else if(k==='class')el.className=v;
    else if(v!==false&&v!=null)el.setAttribute(k,v===true?'':v);
  }
  el.append(...kids.flat().filter(x=>x!=null&&x!==false));
  return el;
}

/* ---------- Dates ---------- */
const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const jour=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||'');return m?new Date(+m[1],m[2]-1,+m[3]):null};
const aujourdhui=()=>{const t=new Date();return new Date(t.getFullYear(),t.getMonth(),t.getDate())};
const court=s=>{const d=jour(s);return d?d.toLocaleDateString('fr-FR',{day:'numeric',month:'long'}):''};
const delai=n=>n===0?'aujourd\'hui':n===1?'demain':'dans '+n+' jours';
function prochain(naissance){
  const n=jour(naissance); if(!n)return null;
  const t=aujourdhui(), le=an=>new Date(an,n.getMonth(),Math.min(n.getDate(),new Date(an,n.getMonth()+1,0).getDate()));
  let d=le(t.getFullYear()); if(d<t)d=le(t.getFullYear()+1);
  return {date:iso(d),jours:Math.round((d-t)/864e5)};
}

/* ---------- État ---------- */
let data={amis:{},cagnottes:{},paiements:{}}, attente=[], ready=false, failed='', info='', saving=0, version=0, chaine=Promise.resolve();
let besoin=null; // 'connexion' ou 'fichier' quand une action de l'utilisateur est nécessaire
let ecran={v:'accueil'};
const brouillons={};

/* Données du tableur, recouvertes par les écritures en cours. */
function table(t){
  const o=Object.assign({},data[t]);
  for(const [tt,id,v] of attente)if(tt===t){ if(v)o[id]=v; else delete o[id]; }
  return Object.values(o);
}
const trouve=(t,id)=>table(t).find(x=>x.id===id);
const amis=()=>table('amis').sort((a,b)=>a.prenom.localeCompare(b.prenom,'fr'));
const paiementsDe=c=>table('paiements').filter(p=>p.cagnotte===c.id);
/* La colonne « Invités » : des identifiants séparés par des virgules ; une personne hors de la liste d'amis
   est notée « identifiant:prénom ». Vide = tous les amis et moi (cagnottes créées avant le choix). */
function lireInvites(texte){
  return String(texte||'').split(',').filter(Boolean).map(x=>{
    const i=x.indexOf(':');
    if(i<0)return {id:x};
    let prenom=x.slice(i+1);
    try{prenom=decodeURIComponent(prenom)}catch(e){/* modifié à la main dans le tableur */}
    return {id:x.slice(0,i),prenom};
  });
}
const noterInvites=liste=>liste.map(x=>x.id==='moi'||!x.id.startsWith('x-')?x.id:x.id+':'+encodeURIComponent(x.prenom)).join(',');
const parDefaut=ami=>['moi',...amis().filter(a=>a.id!==ami).map(a=>a.id)].map(id=>({id}));
/* Participants : les personnes choisies (jamais la personne fêtée), plus toute personne dont un montant est noté. */
function participants(c){
  const payes=paiementsDe(c), liste=[];
  const ajouter=x=>{
    if(x.id===c.ami||liste.some(y=>y.id===x.id))return;
    const a=trouve('amis',x.id), p=payes.find(y=>y.participant===x.id);
    if(x.id==='moi')liste.unshift({id:'moi',prenom:'Moi',tel:''});
    else if(a)liste.push(a);
    else if(x.prenom||p)liste.push({id:x.id,prenom:x.prenom||p.prenom,tel:''});
  };
  const choisis=lireInvites(c.invites);
  (choisis.length?choisis:parDefaut(c.ami)).forEach(ajouter);
  payes.forEach(p=>ajouter({id:p.participant,prenom:p.prenom}));
  return liste.map(x=>{const p=payes.find(y=>y.participant===x.id);return {...x,montant:p?p.montant:null}});
}

/* Cases à cocher « Qui participe ? » avec ajout de personnes hors de la liste d'amis. */
function choixParticipants(c,fete){
  const payes=c?paiementsDe(c):[];
  const actuels=c?participants(c):[];
  const coches=new Set(actuels.map(x=>x.id));
  const autres=actuels.filter(x=>x.id.startsWith('x-')).map(x=>({id:x.id,prenom:x.prenom}));
  if(!c){coches.add('moi');amis().forEach(a=>coches.add(a.id))}
  const personnes=()=>[{id:'moi',prenom:'Moi'},...amis().filter(a=>a.id!==fete()),...autres];
  const grille=h('div',{class:'cases'}), compte=h('span',{class:'muted'});
  const compter=()=>{
    const n=personnes().filter(x=>coches.has(x.id)).length;
    compte.textContent=n+' participant'+(n>1?'s':'');
  };
  const dessiner=()=>{
    grille.replaceChildren(...personnes().map(x=>{
      const recu=payes.some(p=>p.participant===x.id);
      const box=h('input',{type:'checkbox',value:x.id,checked:coches.has(x.id),disabled:recu,onchange:()=>{box.checked?coches.add(x.id):coches.delete(x.id);compter()}});
      return h('label',{class:'case'},box,h('span',{},x.prenom,recu?h('small',{},'a déjà payé'):null));
    }));
    compter();
  };
  const saisie=h('input',{id:'f-autre',autocomplete:'off',maxlength:40,placeholder:'Prénom',onkeydown:e=>{if(e.key==='Enter'){e.preventDefault();ajouter()}}});
  function ajouter(){
    const p=saisie.value.trim();
    if(!p)return;
    let x=autres.find(y=>y.prenom.toLocaleLowerCase('fr')===p.toLocaleLowerCase('fr'));
    if(!x){x={id:'x-'+crypto.randomUUID(),prenom:p};autres.push(x)}
    coches.add(x.id); saisie.value=''; dessiner();
  }
  dessiner();
  return {
    bloc:h('section',{class:'card'},h('div',{class:'ligne'},h('strong',{},'Qui participe ?'),compte),grille,
      h('label',{for:'f-autre'},'Quelqu\'un qui n\'est pas dans mes amis'),
      h('div',{class:'ajout'},saisie,h('button',{class:'mini',type:'button',onclick:ajouter},'Ajouter'))),
    dessiner,
    /* Un prénom tapé mais pas encore ajouté est pris en compte à l'enregistrement. */
    choisis(){ajouter();return personnes().filter(x=>coches.has(x.id))}
  };
}
function bilan(c){
  const l=participants(c), payes=l.filter(x=>x.montant!=null);
  return {liste:l,payes,total:payes.reduce((s,x)=>s+Math.round(x.montant*100),0)/100,attente:l.filter(x=>x.montant==null)};
}

function statut(){
  const s=$('status');
  s.className=failed?'bad':'';
  s.textContent=failed||info||(saving?'Enregistrement…':besoin==='connexion'?'Non connecté':besoin==='fichier'?'Fichier à choisir':ready?'Synchronisé':'Chargement…');
}
function traiter(err){
  if(err instanceof Reconnexion)besoin='connexion';
  else if(err instanceof ChoixFichier)besoin='fichier';
  else return false;
  return true;
}
/* Si l'accès a expiré, l'appui en cours sert à se reconnecter avant d'enregistrer. */
function avecAcces(action){
  if(connecte())return action();
  connecter().then(()=>{besoin=null;failed='';action()},
    ()=>{failed='Non enregistré : reconnectez-vous puis recommencez.';statut()});
}
/* Une écriture : affichage immédiat, puis envoi à la suite des précédentes. */
function envoyer(ops,ensuite){
  avecAcces(()=>{
    attente.push(...ops); saving++; version++; failed='';
    chaine=chaine.then(async()=>{
      let etat=null;
      try{ etat=await ecrire(ops); }
      catch(err){ traiter(err); failed='Non enregistré. Vérifiez la connexion et recommencez.'; }
      attente=attente.filter(o=>!ops.includes(o));
      if(etat)data=etat;
      saving--; version++; rafraichir();
    });
    if(ensuite)ensuite(); else render();
  });
}
async function charger(){
  const v=version;
  try{
    const etat=await lire();
    if(v!==version||saving)return;
    const change=JSON.stringify(etat)!==JSON.stringify(data)||!ready||besoin;
    data=etat; ready=true; besoin=null; failed='';
    if(change)rafraichir(); else statut();
  }catch(err){
    if(!traiter(err))failed='Connexion impossible. Les données affichées peuvent être anciennes.';
    rafraichir();
  }
}
/* Tant qu'un formulaire est à l'écran, ni la synchronisation ni l'expiration de l'accès ne l'effacent. */
const saisie=()=>['edition','ami','rappel'].includes(ecran.v)&&!!$('main').querySelector('input,textarea,select');
function rafraichir(){ if(saisie())statut(); else render(); }

/* ---------- Navigation (le bouton retour du téléphone revient à l'écran précédent) ---------- */
function aller(e,remplacer){
  ecran=e; info=''; history[remplacer?'replaceState':'pushState'](e,'');
  fermer(); render(); window.scrollTo(0,0);
}
const retour=()=>history.length>1&&ecran.v!=='accueil'?history.back():aller({v:'accueil'},true);
window.onpopstate=e=>{ecran=e.state||{v:'accueil'};info='';fermer();render()};

/* ---------- Photos : conservées sur l'appareil qui les a choisies ---------- */
function base(){
  return new Promise((ok,ko)=>{
    const r=indexedDB.open('cagnottes',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('photos');
    r.onsuccess=()=>ok(r.result); r.onerror=()=>ko(r.error);
  });
}
async function photo(mode,id,valeur){
  try{
    const db=await base();
    return await new Promise((ok,ko)=>{
      const tx=db.transaction('photos',mode==='lire'?'readonly':'readwrite'), s=tx.objectStore('photos');
      const r=mode==='lire'?s.get(id):mode==='oter'?s.delete(id):s.put(valeur,id);
      tx.oncomplete=()=>ok(r.result||null); tx.onerror=()=>ko(tx.error);
    });
  }catch(e){return null}
}
async function reduire(fichier){
  const img=await createImageBitmap(fichier,{imageOrientation:'from-image'});
  const k=Math.min(1,1280/Math.max(img.width,img.height));
  const c=h('canvas',{width:Math.round(img.width*k),height:Math.round(img.height*k)});
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  return new Promise((ok,ko)=>c.toBlob(b=>b?ok(b):ko(new Error('Image illisible')),'image/jpeg',.85));
}
function apercu(blob){
  const url=URL.createObjectURL(blob);
  return h('img',{class:'photo',src:url,alt:'Photo choisie',onload:()=>URL.revokeObjectURL(url)});
}

/* ---------- Partage ---------- */
async function copier(texte){
  try{await navigator.clipboard.writeText(texte);return true}catch(e){return false}
}
async function partager(message,blob){
  const copie=copier(message);
  const d={text:message};
  if(blob){
    const f=new File([blob],'cagnotte.jpg',{type:'image/jpeg'});
    if(navigator.canShare&&navigator.canShare({files:[f]}))d.files=[f];
  }
  if(!navigator.share){info=await copie?'Message copié : collez-le dans votre groupe.':'Partage indisponible sur cet appareil.';return statut()}
  try{await navigator.share(d)}
  catch(e){if(e.name!=='AbortError'){info='Partage impossible. Le message est copié : collez-le dans votre groupe.';statut()}}
}
/* Numéro au format international attendu par WhatsApp (numéros français sans indicatif acceptés). */
function numero(tel){
  let n=String(tel||'').replace(/[^\d+]/g,'');
  if(n.startsWith('+'))return n.slice(1);
  if(n.startsWith('00'))return n.slice(2);
  if(n.length===10&&n.startsWith('0'))return '33'+n.slice(1);
  return n;
}

/* ---------- Fenêtre de saisie ---------- */
function fermer(){$('veil').hidden=true;$('sheet').replaceChildren()}
function saisirMontant(c,p){
  const champ=h('input',{id:'f-montant',inputmode:'decimal',autocomplete:'off',value:p.montant==null?'':String(p.montant).replace('.',',')});
  const erreur=h('p',{class:'bad',role:'alert'});
  const id=c.id+'|'+p.id;
  const f=$('sheet');
  f.onsubmit=e=>{
    e.preventDefault();
    const s=champ.value.replace(/\s|€/g,'').replace(',','.'), n=Number(s);
    if(!s||!isFinite(n)||n<=0||n>100000){erreur.textContent='Entrez un montant, par exemple 20 ou 12,50.';return}
    fermer();
    envoyer([['paiements',id,{id,cagnotte:c.id,participant:p.id,prenom:p.prenom,montant:Math.round(n*100)/100}]]);
  };
  f.replaceChildren(
    h('h2',{},p.id==='moi'?'Ma participation':'Reçu de '+p.prenom),
    h('label',{for:'f-montant'},'Montant en euros'),champ,erreur,
    h('button',{class:'btn',type:'submit'},'Valider'),
    p.montant!=null?h('button',{class:'btn2 danger',type:'button',onclick:()=>{fermer();envoyer([['paiements',id,null]])}},'Effacer ce montant'):null,
    h('button',{class:'btn2',type:'button',onclick:fermer},'Annuler'));
  $('veil').hidden=false; champ.focus();
}
/* Bouton à deux appuis pour les suppressions. */
function supprimer(libelle,action){
  const b=h('button',{class:'btn2 danger',type:'button'},libelle);
  b.onclick=()=>{
    if(b.dataset.sur)return action();
    b.dataset.sur='1'; b.textContent='Appuyez encore pour confirmer';
    setTimeout(()=>{delete b.dataset.sur;b.textContent=libelle},4000);
  };
  return b;
}

/* ---------- Écrans ---------- */
const barre=(n,sur)=>{const i=h('div',{});i.style.width=(sur?Math.round(n/sur*100):0)+'%';return h('div',{class:'bar'},i)};
const champ=(id,libelle,el)=>h('div',{class:'champ'},h('label',{for:id},libelle),el);

function carte(c){
  const b=bilan(c);
  return h('button',{class:'card carte',onclick:()=>aller({v:'suivi',id:c.id})},
    h('span',{class:'ligne'},h('span',{class:'nom'},c.prenom),h('span',{class:'muted'},court(c.date))),
    barre(b.payes.length,b.liste.length),
    h('span',{class:'ligne'},h('span',{class:'muted'},b.payes.length+' participant'+(b.payes.length>1?'s':'')+' sur '+b.liste.length),h('strong',{},eur(b.total))));
}

const ECRANS={
  accueil(main){
    $('title').textContent='Mes cagnottes';
    const toutes=table('cagnottes'), ouvertes=toutes.filter(c=>c.etat!=='terminée').sort((a,b)=>a.date.localeCompare(b.date));
    const finies=toutes.filter(c=>c.etat==='terminée').sort((a,b)=>b.date.localeCompare(a.date));
    const tous=amis();
    if(!tous.length){
      main.append(h('section',{class:'card'},h('strong',{},'Pour commencer'),h('span',{class:'muted'},'Ajoutez vos amis avec leur date de naissance. L\'application vous signalera les anniversaires qui approchent.')),
        h('button',{class:'btn',onclick:()=>aller({v:'ami'})},'Ajouter un ami'));
      return;
    }
    const proches=tous.map(a=>({a,p:prochain(a.naissance)})).filter(x=>x.p&&x.p.jours<=45&&!toutes.some(c=>c.ami===x.a.id&&c.date===x.p.date)).sort((x,y)=>x.p.jours-y.p.jours);
    if(proches.length)main.append(h('section',{class:'card alerte'},h('strong',{},'Anniversaires à venir'),
      proches.map(({a,p})=>h('div',{class:'ligne'},h('span',{},a.prenom+', le '+court(p.date)+' ('+delai(p.jours)+')'),
        h('button',{class:'mini',onclick:()=>aller({v:'edition',ami:a.id})},'Préparer')))));
    if(ouvertes.length)main.append(h('div',{class:'muted'},'En cours'),...ouvertes.map(carte));
    else main.append(h('p',{class:'muted'},'Aucune cagnotte en cours.'));
    if(finies.length)main.append(h('div',{class:'muted'},'Terminées'),...finies.map(carte));
    main.append(h('div',{class:'bas'},
      h('button',{class:'btn2',onclick:()=>aller({v:'amis'})},'Mes amis ('+tous.length+')'),
      h('button',{class:'btn',onclick:()=>aller({v:'edition'})},'Nouvelle cagnotte')));
  },

  amis(main){
    $('title').textContent='Mes amis';
    const liste=amis().map(a=>({a,p:prochain(a.naissance)})).sort((x,y)=>(x.p?x.p.jours:999)-(y.p?y.p.jours:999));
    if(liste.length)main.append(h('div',{class:'liste'},liste.map(({a,p})=>h('button',{class:'rang',onclick:()=>aller({v:'ami',id:a.id})},
      h('span',{},a.prenom,h('small',{},a.tel||'')),h('span',{class:'muted'},p?court(p.date):'date à saisir')))));
    else main.append(h('p',{class:'muted'},'Aucun ami pour le moment.'));
    main.append(h('div',{class:'bas'},h('button',{class:'btn',onclick:()=>aller({v:'ami'})},'Ajouter un ami')));
  },

  ami(main){
    const a=ecran.id?trouve('amis',ecran.id):null;
    if(ecran.id&&!a){if(ready)aller({v:'amis'},true);return}
    $('title').textContent=a?a.prenom:'Nouvel ami';
    const prenom=h('input',{id:'f-prenom',autocomplete:'off',maxlength:40,value:a?a.prenom:''});
    const naissance=h('input',{id:'f-naissance',type:'date',value:a?a.naissance:''});
    const tel=h('input',{id:'f-tel',type:'tel',autocomplete:'off',maxlength:25,value:a?a.tel:''});
    const erreur=h('p',{class:'bad',role:'alert'});
    main.append(champ('f-prenom','Prénom',prenom),champ('f-naissance','Date de naissance',naissance),champ('f-tel','Téléphone (pour les rappels)',tel),erreur,
      h('div',{class:'bas'},
        a?supprimer('Retirer de mes amis',()=>envoyer([['amis',a.id,null]],retour)):null,
        h('button',{class:'btn',onclick:()=>{
          const p=prenom.value.trim();
          if(!p){erreur.textContent='Indiquez le prénom.';return}
          const id=a?a.id:crypto.randomUUID();
          envoyer([['amis',id,{id,prenom:p,naissance:naissance.value,tel:tel.value.trim()}]],retour);
        }},'Enregistrer')));
  },

  edition(main){
    const c=ecran.id?trouve('cagnottes',ecran.id):null;
    if(ecran.id&&!c){if(ready)aller({v:'accueil'},true);return}
    $('title').textContent=c?'Modifier la cagnotte':'Nouvelle cagnotte';
    const tous=amis();
    if(!tous.length){main.append(h('p',{},'Ajoutez d\'abord vos amis.'),h('button',{class:'btn',onclick:()=>aller({v:'ami'},true)},'Ajouter un ami'));return}
    const id=c?c.id:(ecran.nouveau=ecran.nouveau||crypto.randomUUID());
    const choisi=c?c.ami:ecran.ami||'';
    const qui=h('select',{id:'f-qui'},h('option',{value:''},'Choisir…'),tous.map(a=>h('option',{value:a.id,selected:a.id===choisi},a.prenom)));
    const date=h('input',{id:'f-date',type:'date',value:c?c.date:''});
    const limite=h('input',{id:'f-limite',type:'date',value:c?c.limite:''});
    const message=h('textarea',{id:'f-message',rows:6,maxlength:2000,placeholder:'Écrivez votre message…'});
    message.value=c?c.message:'';
    const proposer=()=>{
      const a=trouve('amis',qui.value), p=a&&prochain(a.naissance);
      date.value=p?p.date:'';
      if(!p){limite.value='';return}
      const d=jour(p.date); d.setDate(d.getDate()-4);
      limite.value=iso(d<aujourdhui()?aujourdhui():d);
    };
    const choix=choixParticipants(c,()=>qui.value);
    qui.onchange=()=>{proposer();choix.dessiner()}; if(!c&&choisi)proposer();
    let choisie=null, lue=false;
    const cadre=h('div',{},h('div',{class:'vide'},'Votre photo'));
    photo('lire',id).then(b=>{if(b&&!lue){choisie=b;cadre.replaceChildren(apercu(b))}});
    const fichier=h('input',{id:'f-photo',type:'file',accept:'image/*',class:'cache',onchange:async()=>{
      if(!fichier.files[0])return;
      try{choisie=await reduire(fichier.files[0]);lue=true;await photo('mettre',id,choisie);cadre.replaceChildren(apercu(choisie))}
      catch(e){erreur.textContent='Cette image n\'a pas pu être lue.'}
    }});
    const erreur=h('p',{class:'bad',role:'alert'});
    const valider=ensuite=>{
      const a=trouve('amis',qui.value);
      if(!a){erreur.textContent='Choisissez la personne fêtée.';return}
      if(!date.value){erreur.textContent='Indiquez la date de l\'anniversaire.';return}
      const invites=choix.choisis();
      if(!invites.length){erreur.textContent='Cochez au moins un participant.';return}
      envoyer([['cagnottes',id,{id,ami:a.id,prenom:a.prenom,date:date.value,limite:limite.value,message:message.value.trim(),etat:c?c.etat:'',invites:noterInvites(invites)}]],ensuite);
    };
    main.append(champ('f-qui','Pour qui ?',qui),
      h('div',{class:'duo'},champ('f-date','Anniversaire',date),champ('f-limite','Participer avant',limite)),
      choix.bloc,
      champ('f-message','Votre message',message),
      h('div',{class:'muted'},'Pensez à indiquer la date limite, le Wero et la surprise.'),
      cadre,h('label',{class:'btn2',for:'f-photo'},'Choisir une photo'),fichier,erreur,
      h('div',{class:'bas'},
        h('button',{class:'btn2',onclick:()=>valider(()=>c?retour():aller({v:'suivi',id},true))},'Enregistrer'),
        h('button',{class:'btn',onclick:()=>{
          if(!message.value.trim()){erreur.textContent='Écrivez votre message avant de partager.';return}
          valider(()=>{history.replaceState({v:'suivi',id},'');aller({v:'partage',id})});
        }},'Enregistrer et partager')));
  },

  partage(main){
    const c=trouve('cagnottes',ecran.id);
    if(!c){if(ready)aller({v:'accueil'},true);return}
    $('title').textContent='Message à partager';
    const cadre=h('div',{});
    let blob=null;
    const bouton=h('button',{class:'btn',disabled:true,onclick:()=>partager(c.message,blob)},'Partager');
    photo('lire',c.id).then(b=>{blob=b;if(b)cadre.append(apercu(b));bouton.disabled=!c.message&&!b});
    main.append(h('div',{class:'muted'},'Choisissez un groupe sans '+c.prenom+'.'),
      h('div',{class:'bulle'},cadre,h('div',{class:'texte'},c.message||'Aucun message : ajoutez-en un avec « Modifier ».')),
      h('div',{class:'muted'},'Le message est aussi copié : si seule la photo arrive, collez-le dessous.'),
      h('div',{class:'bas'},h('button',{class:'btn2',onclick:()=>aller({v:'edition',id:c.id})},'Modifier'),bouton));
  },

  suivi(main){
    const c=trouve('cagnottes',ecran.id);
    if(!c){if(ready)aller({v:'accueil'},true);return}
    $('title').textContent='Cagnotte de '+c.prenom;
    const b=bilan(c), finie=c.etat==='terminée';
    main.append(h('section',{class:'card'},
        h('div',{class:'muted'},finie?'Total reçu':'Reçu à ce jour'),h('div',{class:'big'},eur(b.total)),barre(b.payes.length,b.liste.length),
        h('div',{class:'muted'},b.payes.length+' participant'+(b.payes.length>1?'s':'')+' sur '+b.liste.length+(c.limite&&!finie?', jusqu\'au '+court(c.limite):''))),
      h('div',{class:'muted'},'Touchez un nom pour noter un montant.'),
      h('div',{class:'liste'},b.liste.map(p=>h('button',{class:'rang',onclick:()=>saisirMontant(c,p)},
        h('span',{},p.prenom),p.montant!=null?h('strong',{class:'ok'},eur(p.montant)):h('span',{class:'muted'},'en attente')))));
    const relance=b.attente.filter(x=>x.id!=='moi');
    main.append(h('div',{class:'bas'},
      !finie&&relance.length?h('button',{class:'btn',onclick:()=>aller({v:'rappel',id:c.id})},'Écrire un rappel ('+relance.length+')'):null,
      h('button',{class:'btn2',onclick:()=>aller({v:'partage',id:c.id})},'Voir le message à partager'),
      h('button',{class:'btn2',onclick:()=>aller({v:'edition',id:c.id})},'Modifier'),
      h('button',{class:'btn2',onclick:()=>envoyer([['cagnottes',c.id,{...c,etat:finie?'':'terminée',invites:finie?c.invites:noterInvites(b.liste)}]])},finie?'Rouvrir la cagnotte':'Terminer la cagnotte'),
      supprimer('Supprimer la cagnotte',()=>{
        photo('oter',c.id);
        envoyer([...paiementsDe(c).map(p=>['paiements',p.id,null]),['cagnottes',c.id,null]],()=>aller({v:'accueil'},true));
      })));
  },

  rappel(main){
    const c=trouve('cagnottes',ecran.id);
    if(!c){if(ready)aller({v:'accueil'},true);return}
    $('title').textContent='Rappel';
    const relance=bilan(c).attente.filter(x=>x.id!=='moi');
    const texte=h('textarea',{id:'f-rappel',rows:5,maxlength:1000,placeholder:'Écrivez votre rappel…'});
    texte.value=brouillons[c.id]||'';
    const erreur=h('p',{class:'bad',role:'alert'});
    const lien=(libelle,p,url)=>h('a',{class:'mini',href:'#',target:'_blank',rel:'noopener',onclick:e=>{
      const m=texte.value.trim();
      if(!m){e.preventDefault();erreur.textContent='Écrivez d\'abord votre rappel.';return}
      e.currentTarget.href=url(numero(p.tel),encodeURIComponent(m));
    }},libelle);
    texte.oninput=()=>{brouillons[c.id]=texte.value;erreur.textContent=''};
    main.append(champ('f-rappel','Votre rappel',texte),erreur,
      h('button',{class:'btn',onclick:()=>{const m=texte.value.trim();if(!m){erreur.textContent='Écrivez d\'abord votre rappel.';return}partager(m,null)}},'Partager dans un groupe'),
      h('div',{class:'muted'},'Dans un groupe sans '+c.prenom+'. Ou un par un, à ceux qui n\'ont pas encore participé :'),
      h('div',{class:'liste'},relance.map(p=>h('div',{class:'rang'},h('span',{},p.prenom),
        p.tel?h('span',{class:'actions'},lien('WhatsApp',p,(n,m)=>'https://wa.me/'+n+'?text='+m),lien('SMS',p,(n,m)=>'sms:+'+n+'?body='+m))
          :h('span',{class:'muted'},'pas de numéro')))));
  }
};

function render(){
  statut();
  const main=$('main'); main.replaceChildren();
  $('back').hidden=ecran.v==='accueil'||!!besoin;
  if(besoin){
    $('title').textContent='Mes cagnottes';
    const fichier=besoin==='fichier';
    main.append(h('section',{class:'card'},
        h('strong',{},fichier?'Choisissez le tableur':'Connexion à Google'),
        h('span',{class:'muted'},fichier?'Sélectionnez « Mes cagnottes (application) » dans votre Drive.':'Vos données sont dans votre Google Drive.')),
      h('button',{class:'btn',onclick:async()=>{
        failed='';
        try{
          if(!connecte())await connecter();
          if(fichier){
            const id=await choisirFichier();
            if(!await retenirClasseur(id)){failed='Ce fichier n\'est pas « Mes cagnottes (application) ».';return statut()}
          }
          besoin=null; render(); charger();
        }catch(e){failed=e.message==='Annulé'?'':'Connexion impossible. Réessayez.';statut()}
      }},fichier?'Choisir le fichier':'Se connecter'));
    return;
  }
  if(!ready){main.append(h('p',{class:'muted'},'Chargement…'));return}
  ECRANS[ecran.v](main);
}

$('back').onclick=retour;
$('veil').onclick=e=>{if(e.target===$('veil'))fermer()};
history.replaceState(ecran,'');
if(!connecte())besoin='connexion';
render();
if(!besoin)charger();
setInterval(()=>{if(!document.hidden&&!besoin&&!saving&&!saisie())charger()},15000);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden||saisie())return;
  if(!connecte()&&!besoin){besoin='connexion';render()}
  else if(!besoin&&!saving)charger();
});
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
