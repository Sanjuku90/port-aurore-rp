'use strict';
/* Chargeur GLB 2.0 complet (binaire .glb + fallback base64 .glb.js) :
   - EXT_meshopt_compression (via js/lib/meshopt_decoder.js, licence MIT)
   - KHR_mesh_quantization (déquantification des attributs normalisés)
   - EXT_texture_webp (textures WebP natives du navigateur)
   Catalogue intégré : 45 voitures réelles · 7 avions · 24 bâtiments · 8 personnages riggés. */
(function(){
const G=window.GLB53={};
const CT={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array};
const NC={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
const MODERN=!!THREE.SRGBColorSpace;
const srgbOut=()=>{if(MODERN)return true;try{return renderer.outputEncoding===THREE.sRGBEncoding;}catch(e){return false;}};

function merge(list){
  let nv=0,ni=0;list.forEach(g=>{nv+=g.attributes.position.count;ni+=g.index?g.index.count:g.attributes.position.count;});
  const P=new Float32Array(nv*3),N=new Float32Array(nv*3),U=new Float32Array(nv*2),I=new Uint32Array(ni);let vo=0,io=0;
  list.forEach(g=>{
    const c=g.attributes.position.count;
    P.set(g.attributes.position.array,vo*3);
    if(g.attributes.normal&&g.attributes.normal.array.length>=c*3)N.set(g.attributes.normal.array.subarray(0,c*3),vo*3);
    if(g.attributes.uv&&g.attributes.uv.array.length>=c*2)U.set(g.attributes.uv.array.subarray(0,c*2),vo*2);
    if(g.index){const ix=g.index.array;for(let k=0;k<ix.length;k++)I[io+k]=ix[k]+vo;io+=ix.length;}
    else{for(let k=0;k<c;k++)I[io+k]=vo+k;io+=c;}
    vo+=c;
  });
  const o=new THREE.BufferGeometry();
  o.setAttribute('position',new THREE.BufferAttribute(P,3));
  o.setAttribute('normal',new THREE.BufferAttribute(N,3));
  o.setAttribute('uv',new THREE.BufferAttribute(U,2));
  o.setIndex(new THREE.BufferAttribute(I,1));
  return o;
}
function mergeBy(meshes,toLocal){
  const by=new Map();
  meshes.forEach(o=>{
    const g=o.geometry.clone();
    g.applyMatrix4(toLocal?new THREE.Matrix4().multiplyMatrices(toLocal,o.matrixWorld):o.matrixWorld);
    if(!g.attributes.normal)g.computeVertexNormals();
    if(!by.has(o.material))by.set(o.material,[]);
    by.get(o.material).push(g);
  });
  const grp=new THREE.Group();
  by.forEach((gs,mat)=>{const m=new THREE.Mesh(merge(gs),mat);m.castShadow=true;m.receiveShadow=true;grp.add(m);});
  return grp;
}

/* Décompression préalable de tous les bufferViews utilisant EXT_meshopt_compression */
function decodeMeshoptBufferViews(J,bin){
  const views=J.bufferViews||[],out=new Array(views.length);
  const md=window.MeshoptDecoder;
  let need=false;
  for(let i=0;i<views.length;i++){if(views[i].extensions&&views[i].extensions.EXT_meshopt_compression){need=true;break;}}
  if(need&&!md)throw new Error('MeshoptDecoder absent');
  for(let i=0;i<views.length;i++){
    const v=views[i],ext=v.extensions&&v.extensions.EXT_meshopt_compression;
    if(ext){
      const target=new Uint8Array(ext.count*ext.byteStride);
      const src=new Uint8Array(bin,ext.byteOffset||0,ext.byteLength);
      md.decodeGltfBuffer(target,ext.count,ext.byteStride,src,ext.mode,ext.filter||'NONE');
      out[i]={buf:target.buffer,off:0,len:target.byteLength,stride:v.byteStride||ext.byteStride};
    }else{
      out[i]={buf:bin,off:v.byteOffset||0,len:v.byteLength,stride:v.byteStride||0};
    }
  }
  return out;
}

function makePaintMatcher(spec){
  if(!spec)return /CarPaint_Max\d*$/;
  if(spec instanceof RegExp)return spec;
  if(typeof spec==='function')return {test:spec};
  if(Array.isArray(spec)){const s=new Set(spec.map(x=>String(x).toLowerCase()));return {test:nm=>s.has(String(nm||'').toLowerCase())};}
  return new RegExp(String(spec),'i');
}

function readNormFactor(ct){return ct===5120?127:ct===5121?255:ct===5122?32767:ct===5123?65535:1;}

function readAccessor(J,bvs,i,forceFloat){
  const a=J.accessors[i],bv=bvs[a.bufferView],T=CT[a.componentType],n=NC[a.type],cs=T.BYTES_PER_ELEMENT;
  const base=bv.off+(a.byteOffset||0),stride=bv.stride||cs*n;
  let arr;
  if(stride===cs*n&&base%cs===0){arr=new T(bv.buf,base,a.count*n);}
  else{
    arr=new T(a.count*n);const b=new DataView(bv.buf);
    for(let k=0;k<a.count;k++)for(let c=0;c<n;c++){
      const o=base+k*stride+c*cs;
      arr[k*n+c]=T===Float32Array?b.getFloat32(o,true):T===Uint32Array?b.getUint32(o,true):T===Uint16Array?b.getUint16(o,true):T===Int16Array?b.getInt16(o,true):T===Int8Array?b.getInt8(o):b.getUint8(o);
    }
  }
  if((a.normalized||forceFloat)&&T!==Float32Array){
    const f=new Float32Array(arr.length),div=a.normalized?readNormFactor(a.componentType):1,signed=a.componentType===5120||a.componentType===5122;
    for(let k=0;k<arr.length;k++){const v=arr[k]/div;f[k]=signed&&a.normalized?Math.max(v,-1):v;}
    return f;
  }
  return arr;
}

function extractGlbChunks(buf){
  const dv=new DataView(buf);
  if(dv.getUint32(0,true)!==0x46546C67)throw new Error('En-tête GLB invalide');
  let off=12,J=null,bin=null;
  while(off<buf.byteLength){
    const len=dv.getUint32(off,true),ty=dv.getUint32(off+4,true),d=buf.slice(off+8,off+8+len);
    if(ty===0x4E4F534A)J=JSON.parse(new TextDecoder().decode(d));
    else if(ty===0x004E4942)bin=d;
    off+=8+len;
  }
  return {J,bin};
}

function buildMaterials(J,bvs,paintSpec){
  const sr=srgbOut(),texC={};
  const tex=(ti,color)=>{
    if(!ti)return null;
    const key=ti.index+'|'+color+'|'+JSON.stringify(ti.extensions||{});
    if(texC[key])return texC[key];
    const tdef=J.textures[ti.index];if(!tdef)return null;
    const srcIdx=tdef.source!=null?tdef.source:(tdef.extensions&&tdef.extensions.EXT_texture_webp&&tdef.extensions.EXT_texture_webp.source);
    if(srcIdx==null)return null;
    const im=J.images[srcIdx];if(!im||im.bufferView==null)return null;
    const bv=bvs[im.bufferView];
    const img=new Image(),t=new THREE.Texture(img);
    t.flipY=false;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;
    if(color){if(MODERN)t.colorSpace=THREE.SRGBColorSpace;else if(sr)t.encoding=THREE.sRGBEncoding;}
    img.onload=()=>{t.needsUpdate=true;};
    img.src=URL.createObjectURL(new Blob([new Uint8Array(bv.buf,bv.off,bv.len)],{type:im.mimeType||'image/png'}));
    const x=ti.extensions&&ti.extensions.KHR_texture_transform;
    if(x){if(x.offset)t.offset.set(x.offset[0],x.offset[1]);if(x.scale)t.repeat.set(x.scale[0],x.scale[1]);if(x.rotation)t.rotation=x.rotation;}
    return texC[key]=t;
  };
  const paintRe=makePaintMatcher(paintSpec);
  return (J.materials||[]).map(m=>{
    const p=m.pbrMetallicRoughness||{},nm=m.name||'',bc=p.baseColorFactor||[1,1,1,1];
    const c=new THREE.Color(bc[0],bc[1],bc[2]);if(!sr)c.convertLinearToSRGB();
    const o={color:c,roughness:Math.max(.22,p.roughnessFactor==null?.8:p.roughnessFactor),metalness:Math.min(.65,p.metallicFactor==null?0:p.metallicFactor),side:m.doubleSided?THREE.DoubleSide:THREE.FrontSide};
    if(p.baseColorTexture)o.map=tex(p.baseColorTexture,true);
    if(m.normalTexture)o.normalMap=tex(m.normalTexture,false);
    if(m.emissiveFactor&&(m.emissiveFactor[0]+m.emissiveFactor[1]+m.emissiveFactor[2])>0){
      o.emissive=new THREE.Color(m.emissiveFactor[0],m.emissiveFactor[1],m.emissiveFactor[2]);
      const es=m.extensions&&m.extensions.KHR_materials_emissive_strength;
      if(es&&es.emissiveStrength)o.emissiveIntensity=Math.min(3,es.emissiveStrength);
    }
    if(m.emissiveTexture)o.emissiveMap=tex(m.emissiveTexture,true);
    const glass=/glass|window|windshield|vitre/i.test(nm);
    if(glass||m.alphaMode==='BLEND'){
      o.transparent=true;o.opacity=glass?(/light/i.test(nm)?.55:.38):bc[3];o.depthWrite=false;
      if(glass&&!/light/i.test(nm)){o.color=new THREE.Color(0x1a2530);o.metalness=.2;o.roughness=.08;}
    }
    if(m.alphaMode==='MASK')o.alphaTest=m.alphaCutoff==null?.5:m.alphaCutoff;
    const mm=new THREE.MeshStandardMaterial(o);mm.name=nm;
    if(paintRe.test(nm))mm.userData.paint=1;
    return mm;
  });
}

function buildSceneTree(J,bvs,mats,wheelRe){
  const def=new THREE.MeshStandardMaterial({color:0x888888});
  const root=new THREE.Group(),wheelNodes=[];
  const build=(i,parent)=>{
    const n=J.nodes[i],o=new THREE.Group();o.name=n.name||'';
    if(n.matrix){o.matrix.fromArray(n.matrix);o.matrix.decompose(o.position,o.quaternion,o.scale);}
    else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);}
    parent.add(o);
    if(wheelRe&&wheelRe.test(o.name))wheelNodes.push(o);
    if(n.mesh!=null)J.meshes[n.mesh].primitives.forEach(p=>{
      if(p.mode!=null&&p.mode!==4)return;
      if(!p.attributes||p.attributes.POSITION==null)return;
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.BufferAttribute(readAccessor(J,bvs,p.attributes.POSITION,true),3));
      if(p.attributes.NORMAL!=null)g.setAttribute('normal',new THREE.BufferAttribute(readAccessor(J,bvs,p.attributes.NORMAL,true),3));
      if(p.attributes.TEXCOORD_0!=null)g.setAttribute('uv',new THREE.BufferAttribute(readAccessor(J,bvs,p.attributes.TEXCOORD_0,true),2));
      if(p.indices!=null){let ix=readAccessor(J,bvs,p.indices,false);if(ix instanceof Uint8Array||ix instanceof Int8Array)ix=new Uint16Array(ix);g.setIndex(new THREE.BufferAttribute(ix,1));}
      if(!p.attributes.NORMAL)g.computeVertexNormals();
      o.add(new THREE.Mesh(g,p.material!=null?mats[p.material]:def));
    });
    (n.children||[]).forEach(c=>build(c,o));
    return o;
  };
  ((J.scenes&&J.scenes[J.scene||0]&&J.scenes[J.scene||0].nodes)||[]).forEach(i=>build(i,root));
  return {root,wheelNodes};
}

G.parse=function(buf,opts){
  opts=opts||{};
  const {J,bin}=extractGlbChunks(buf);
  const bvs=decodeMeshoptBufferViews(J,bin);
  const mats=buildMaterials(J,bvs,opts.paint);
  const wgRe=opts.wheelGroup||(opts.wheelMat?null:/^(group[1-4]|wheel-(fl|fr|rl|rr)(-lr)?)$/i);
  const {root,wheelNodes}=buildSceneTree(J,bvs,mats,opts.static?null:wgRe);
  const fix=new THREE.Group();fix.add(root);fix.updateMatrixWorld(true);
  let s=new THREE.Box3().setFromObject(fix).getSize(new THREE.Vector3());
  if(!opts.keepOrient&&s.x>s.z)fix.rotation.y=Math.PI/2;
  if(opts.frontPlus===false)fix.rotation.y+=Math.PI;
  fix.updateMatrixWorld(true);
  const meshes=[];root.traverse(o=>{if(o.isMesh)meshes.push(o);});
  const out=new THREE.Group(),body=new THREE.Group();out.add(body);
  const pivots=[],inWheel=new Set();
  if(!opts.static){
    let sets=[];
    if(wgRe&&wheelNodes.length){
      wheelNodes.forEach(w=>{const set=[];w.traverse(o=>{if(o.isMesh&&!(opts.keepStatic&&opts.keepStatic.test(o.material.name||'')))set.push(o);});if(set.length)sets.push(set);});
    }else if(opts.wheelMat){
      const pcs=meshes.filter(o=>opts.wheelMat.test(o.material.name||'')).map(o=>({o,c:new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3())}));
      if(pcs.length){const bb=new THREE.Box3();pcs.forEach(p=>bb.expandByPoint(p.c));const mid=bb.getCenter(new THREE.Vector3()),q=[[],[],[],[]];
        pcs.forEach(p=>q[(p.c.x>mid.x?1:0)+(p.c.z>mid.z?2:0)].push(p.o));sets=q.filter(a=>a.length);}
    }
    sets.forEach(set=>{
      const b=new THREE.Box3();set.forEach(o=>b.expandByObject(o));if(b.isEmpty())return;
      const pv=new THREE.Group();pv.position.copy(b.getCenter(new THREE.Vector3()));pv.name='wheel53';body.add(pv);pv.updateMatrixWorld(true);
      const m=mergeBy(set,new THREE.Matrix4().copy(pv.matrixWorld).invert());m.children.slice().forEach(c=>pv.add(c));
      pivots.push(pv);set.forEach(o=>inWheel.add(o));
    });
  }
  const rest=meshes.filter(o=>!inWheel.has(o));
  if(rest.length)body.add(mergeBy(rest));
  const b=new THREE.Box3().setFromObject(body);s=b.getSize(new THREE.Vector3());
  const c=b.getCenter(new THREE.Vector3());
  let k=1;
  if(opts.height&&s.y>0)k=opts.height/s.y;
  else if(opts.width&&s.x>0)k=opts.width/s.x;
  else if(s.z>0)k=(opts.length||4.3)/s.z;
  body.scale.setScalar(k);body.position.set(-c.x*k,-b.min.y*k,-c.z*k);
  out.userData.wheels=pivots;out.userData.size=s.clone().multiplyScalar(k);
  return out;
};

/* ---------- peinture : change la couleur de la carrosserie ---------- */
G.paint=function(root,hex){
  root.traverse(o=>{
    if(o.isMesh&&o.material&&o.material.userData&&o.material.userData.paint){
      if(!o.userData.own53){o.material=o.material.clone();o.userData.own53=1;}
      o.material.color.setHex(hex);
    }
  });
};

/* ---------- décodage réseau / base64 ---------- */
async function ensureMeshopt(){
  if(window.MeshoptDecoder&&window.MeshoptDecoder.ready){await window.MeshoptDecoder.ready;}
}
function fetchBuf(url){
  return fetch(url).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status+' '+url);return r.arrayBuffer();});
}
function b64buf(d){
  return new Promise((ok,ko)=>{
    const go=()=>{try{const s=atob(window[d.g]),u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);window[d.g]=null;ok(u.buffer);}catch(e){ko(e);}};
    if(window[d.g])return go();
    const sc=document.createElement('script');sc.src=d.src;sc.onload=go;sc.onerror=()=>ko(new Error('chargement '+d.src));document.head.appendChild(sc);
  });
}

/* ---------- registre complet : 45 voitures réelles ---------- */
const CAR_LEN={sports:4.45,coupe:4.55,sedan:4.65,hatchback:4.1,suv:4.75,wagon:4.65,minivan:5.15,van:4.55,pickup:5.25};
const CAR_PACK=[
  {id:'r34',n:'Nissan Skyline GT-R R34',cat:'sports',url:'assets/models/cars/r34.glb',p:['paint-0'],len:4.6,price:14500,vmax:290,acc:3.6,ch:330},
  {id:'p930',n:'Porsche 911 Turbo (930)',cat:'sports',url:'assets/models/cars/930.glb',p:['paint-0'],len:4.29,price:16200,vmax:280,acc:4.2,ch:300},
  {id:'s15',n:'Nissan Silvia S15',cat:'coupe',url:'assets/models/cars/s15.glb',p:['paint-0'],len:4.44,price:9800,vmax:250,acc:4.9,ch:250},
  {id:'centenario',n:'Lamborghini Centenario LP 770-4',cat:'sports',url:'assets/models/cars/centenario.glb',p:['paint-0'],len:4.92,price:36000,vmax:350,acc:2.4,ch:770},
  {id:'terzo',n:'Lamborghini Terzo Millennio',cat:'sports',url:'assets/models/cars/terzo.glb',p:['paint-0','Carosserie'],len:4.8,price:42000,vmax:365,acc:2.1,ch:1050},
  {id:'carrera4s',n:'Porsche 911 Carrera 4S',cat:'sports',url:'assets/models/cars/carrera.glb',p:['paint-0'],len:4.52,price:18900,vmax:306,acc:3.4,ch:450},
  {id:'alfa-romeo-4c',n:'Alfa Romeo 4C',cat:'sports',url:'assets/models/cars/alfa-romeo-4c.glb',p:['CAR_BODY_PAINT']},
  {id:'aston-martin-db11',n:'Aston Martin DB11',cat:'sports',url:'assets/models/cars/aston-martin-db11.glb',p:['amdb11_grey']},
  {id:'aston-martin-vantage',n:'Aston Martin Vantage',cat:'sports',url:'assets/models/cars/aston-martin-vantage.glb',p:['Coloured']},
  {id:'audi-a1',n:'Audi A1',cat:'hatchback',url:'assets/models/cars/audi-a1.glb',p:['body1']},
  {id:'audi-a3',n:'Audi A3',cat:'sedan',url:'assets/models/cars/audi-a3.glb',p:['Material__392']},
  {id:'audi-a5',n:'Audi A5',cat:'coupe',url:'assets/models/cars/audi-a5.glb',p:['Vehicle_Exterior_mm_ext']},
  {id:'audi-q3',n:'Audi Q3',cat:'suv',url:'assets/models/cars/audi-q3.glb',p:['Carpaint_Pearl_Orange']},
  {id:'audi-q7',n:'Audi Q7',cat:'suv',url:'assets/models/cars/audi-q7.glb',p:['varnish']},
  {id:'audi-rs3',n:'Audi RS3',cat:'sports',url:'assets/models/cars/audi-rs3.glb',p:['Vehicle_Exterior_mm_ext']},
  {id:'audi-tt',n:'Audi TT',cat:'sports',url:'assets/models/cars/audi-tt.glb',p:['metal']},
  {id:'bmw-320i',n:'BMW 320i',cat:'sedan',url:'assets/models/cars/bmw-320i.glb',p:['material_0']},
  {id:'bmw-e34',n:'BMW E34',cat:'sedan',url:'assets/models/cars/bmw-e34.glb',p:['body_paint']},
  {id:'bmw-serie-1',n:'BMW Série 1',cat:'hatchback',url:'assets/models/cars/bmw-serie-1.glb',p:['wire_170177195']},
  {id:'bmw-serie-7',n:'BMW Série 7',cat:'sedan',url:'assets/models/cars/bmw-serie-7.glb',p:['07_-_Default']},
  {id:'bmw-x1',n:'BMW X1',cat:'suv',url:'assets/models/cars/bmw-x1.glb',p:['Material_1']},
  {id:'bmw-x6',n:'BMW X6',cat:'suv',url:'assets/models/cars/bmw-x6.glb',p:['Material.001']},
  {id:'bmw-x7',n:'BMW X7',cat:'suv',url:'assets/models/cars/bmw-x7.glb',p:['Scene_-_Root']},
  {id:'bmw-z4',n:'BMW Z4',cat:'sports',url:'assets/models/cars/bmw-z4.glb',p:['Body1Mtl']},
  {id:'byd-dolphin',n:'BYD Dolphin',cat:'hatchback',url:'assets/models/cars/byd-dolphin.glb',p:['Scene_-_Root']},
  {id:'byd-seal',n:'BYD Seal',cat:'sedan',url:'assets/models/cars/byd-seal.glb',p:['Scene_-_Root']},
  {id:'chevrolet-camaro',n:'Chevrolet Camaro',cat:'coupe',url:'assets/models/cars/chevrolet-camaro.glb',p:['Meshpart1Mtl']},
  {id:'chevrolet-corvette',n:'Chevrolet Corvette',cat:'sports',url:'assets/models/cars/chevrolet-corvette.glb',p:['nodamage']},
  {id:'chevrolet-equinox',n:'Chevrolet Equinox',cat:'suv',url:'assets/models/cars/chevrolet-equinox.glb',p:['Material']},
  {id:'chevrolet-silverado',n:'Chevrolet Silverado',cat:'pickup',url:'assets/models/cars/chevrolet-silverado.glb',p:['M_Body_paint.002']},
  {id:'dodge-challenger',n:'Dodge Challenger',cat:'coupe',url:'assets/models/cars/dodge-challenger.glb',p:['visse.001']},
  {id:'dodge-charger-police',n:'Dodge Charger Police',cat:'coupe',url:'assets/models/cars/dodge-charger-police.glb',p:['Body']},
  {id:'dodge-ram',n:'Dodge RAM',cat:'pickup',url:'assets/models/cars/dodge-ram.glb',p:['1___Default']},
  {id:'dodge-viper',n:'Dodge Viper',cat:'sports',url:'assets/models/cars/dodge-viper.glb',p:['RRViper_turbo_black']},
  {id:'ford-f-250',n:'Ford F-250',cat:'pickup',url:'assets/models/cars/ford-f-250.glb',p:['.006__0']},
  {id:'mercedes-benz-sprinter',n:'Mercedes-Benz Sprinter',cat:'minivan',url:'assets/models/cars/mercedes-benz-sprinter.glb',p:['Color_A10']},
  {id:'mitsubishi-l200',n:'Mitsubishi L200',cat:'pickup',url:'assets/models/cars/mitsubishi-l200.glb',p:['Body']},
  {id:'nissan-frontier',n:'Nissan Frontier',cat:'pickup',url:'assets/models/cars/nissan-frontier.glb',p:['Navara']},
  {id:'tesla-cybertruck',n:'Tesla Cybertruck',cat:'pickup',url:'assets/models/cars/tesla-cybertruck.glb',p:['body']},
  {id:'volvo-v60',n:'Volvo V60',cat:'wagon',url:'assets/models/cars/volvo-v60.glb',p:['body_paint']},
  {id:'vw-kombi',n:'Volkswagen Kombi',cat:'van',url:'assets/models/cars/vw-kombi.glb',p:['kombi02blinn1SG1']},
  {id:'vw-transporter',n:'Volkswagen Transporter T1',cat:'van',url:'assets/models/cars/vw-transporter.glb',p:['Blue_Car_Paint']},
  {id:'fire_truck',n:'Camion de pompiers',cat:'pickup',url:'assets/models/cars/fire_truck.glb',p:[],len:8.2,price:24000,vmax:125,acc:12.0,ch:420},
  {id:'airport_truck',n:'Camion d’aéroport',cat:'pickup',url:'assets/models/cars/airport_truck.glb',p:[],len:7.4,price:14000,vmax:110,acc:14.0,ch:280}
];
G.CAR_PACK=CAR_PACK;

G.MODELS={
  golf76:{src:'assets/golf-gti-mk1.glb.js',g:'GOLF_GLB_B64',o:{length:4.1}},
  nsx19:{src:'assets/honda-nsx-2019.glb.js',g:'NSX_GLB_B64',o:{length:4.45,wheelMat:/3DWheel/,paint:/^NSXPaint_Material1$/}},
  m4gt3:{src:'assets/bmw-m4-gt3-evo.glb.js',g:'M4_GLB_B64',o:{length:4.75,wheelGroup:/^3DWheel (Front|Rear) [LR]$/,keepStatic:/Tire_Brake/,paint:/car_paint/i}}
};
CAR_PACK.forEach(c=>{
  G.MODELS[c.id]={url:c.url,o:{length:c.len||CAR_LEN[c.cat]||4.5,paint:c.p}};
});

G.AIRCRAFT={
  a320:'assets/models/aircraft/A320_nologo.glb',
  a350:'assets/models/aircraft/A350_nologo.glb',
  a380:'assets/models/aircraft/A380_nologo.glb',
  b737:'assets/models/aircraft/B737_nologo.glb',
  b787:'assets/models/aircraft/B787_nologo.glb',
  evtol:'assets/models/aircraft/EVTOL_nologo.glb',
  drone:'assets/models/aircraft/drone_nologo.glb',
  helicopter:'assets/models/aircraft/helicopter.glb'
};
G.BUILDINGS=[
  '2-houses','airport1','airport2','airport3','cinema','firestation','firestation2',
  'hospital','hospital2','house','house2','market','park','parking','policestation',
  'road-lamps','shop','shop2','skyscraper','skyscraper2','swimpool','train','trainstation',
  'trainstation-large','tree1','tree2','tree3','villa','villa-with-pool2','villa2','watertower','windpark'
].reduce((m,id)=>{m[id]='assets/models/buildings/'+id+'.glb';return m;},{});
G.PROPS={
  chair:'assets/models/props/SheenChair.glb',
  coffeemat:'assets/models/props/coffeemat.glb',
  boombox:'assets/models/props/BoomBox.glb',
  bike:'assets/models/props/CarbonFrameBike.glb',
  mug:'assets/models/props/coffeeMug.glb'
};
G.CHARACTERS=[
  'business-man','business-woman','casual-man','casual-woman',
  'construction-worker','doctor','runner-woman','soldier'
].reduce((m,id)=>{m[id]='assets/models/characters/'+id+'.glb';return m;},{});

G.CAR_COUNT=Object.keys(G.MODELS).length;
G.AIRCRAFT_COUNT=Object.keys(G.AIRCRAFT).length;
G.BUILDING_COUNT=Object.keys(G.BUILDINGS).length;
G.CHARACTER_COUNT=Object.keys(G.CHARACTERS).length;
G.PROP_COUNT=Object.keys(G.PROPS).length;

const tpl={},pend={};
G.load=function(id){
  const d=G.MODELS[id];if(!d)return Promise.reject(new Error('modèle inconnu : '+id));
  if(tpl[id])return Promise.resolve(tpl[id]);
  const job=(async()=>{
    await ensureMeshopt();
    const buf=d.url?await fetchBuf(d.url):await b64buf(d);
    const o=Object.assign({},d.o);if(id==='golf76')o.frontPlus=G.frontPlus;
    const t=G.parse(buf,o);delete t.userData.wheels;return tpl[id]=t;
  })().catch(e=>{delete pend[id];throw e;});
  return pend[id]||(pend[id]=job);
};
G.make=function(id,color){
  return G.load(id).then(t=>{
    const c=t.clone(true);if(color!=null)G.paint(c,color);
    c.userData.wheels=[];c.traverse(o=>{if(o.name==='wheel53')c.userData.wheels.push(o);});
    return c;
  });
};
G.loadAsset=function(url,opts){
  const key='url:'+url+'|'+JSON.stringify(opts||{});
  if(tpl[key])return Promise.resolve(tpl[key].clone(true));
  if(!pend[key]){
    pend[key]=(async()=>{
      await ensureMeshopt();
      const buf=await fetchBuf(url);
      return tpl[key]=G.parse(buf,Object.assign({static:true},opts||{}));
    })().catch(e=>{delete pend[key];throw e;});
  }
  return pend[key].then(t=>t.clone(true));
};
G.loadAircraft=(id,len)=>G.AIRCRAFT[id]?G.loadAsset(G.AIRCRAFT[id],{length:len||42,static:true}):Promise.reject(new Error('avion inconnu : '+id));
G.loadBuilding=(id,h)=>G.BUILDINGS[id]?G.loadAsset(G.BUILDINGS[id],{height:h||10,static:true,keepOrient:true}):Promise.reject(new Error('bâtiment inconnu : '+id));
G.loadProp=(id,h)=>G.PROPS[id]?G.loadAsset(G.PROPS[id],{height:h||0.85,static:true,keepOrient:true}):Promise.reject(new Error('objet inconnu : '+id));
G.loadCharacter=(id,h)=>G.CHARACTERS[id]?G.loadRiggedCharacter(id,h||1.78):Promise.reject(new Error('personnage inconnu : '+id));

/* ---------- Chargeur complet de personnages riggés (SkinnedMesh + Skeleton + Animations) ---------- */
function cloneRigged(src){
  const out=src.root.clone(true);
  const bonesByName=new Map();
  out.traverse(o=>{if(o.isBone&&o.name)bonesByName.set(o.name,o);});
  out.traverse(o=>{
    if(o.isSkinnedMesh&&o.userData.boneNames53){
      const bones=o.userData.boneNames53.map(nm=>bonesByName.get(nm)).filter(Boolean);
      const invs=o.userData.invBind53.map(m=>m.clone());
      o.bind(new THREE.Skeleton(bones,invs),o.bindMatrix);
      o.frustumCulled=false;o.castShadow=true;o.receiveShadow=true;
    }
  });
  return {root:out,clips:src.clips};
}

function parseRiggedGlb(buf,targetHeight){
  const {J,bin}=extractGlbChunks(buf);
  const bvs=decodeMeshoptBufferViews(J,bin);
  const mats=buildMaterials(J,bvs,/^$/);
  const def=new THREE.MeshStandardMaterial({color:0xcccccc,roughness:.75});
  const jointSet=new Set();
  (J.skins||[]).forEach(sk=>(sk.joints||[]).forEach(ji=>jointSet.add(ji)));
  const nodeObjs=new Array((J.nodes||[]).length);
  const nodeNames=new Array((J.nodes||[]).length);
  (J.nodes||[]).forEach((n,i)=>{
    const nm=n.name||('node_'+i);nodeNames[i]=nm;
    const o=jointSet.has(i)?new THREE.Bone():new THREE.Group();
    o.name=nm;
    if(n.matrix){o.matrix.fromArray(n.matrix);o.matrix.decompose(o.position,o.quaternion,o.scale);}
    else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);}
    nodeObjs[i]=o;
  });
  const modelRoot=new THREE.Group();modelRoot.name='rigged_root';
  const hasParent=new Set();
  (J.nodes||[]).forEach(n=>(n.children||[]).forEach(ci=>hasParent.add(ci)));
  (J.nodes||[]).forEach((n,i)=>{
    (n.children||[]).forEach(ci=>{if(nodeObjs[ci])nodeObjs[i].add(nodeObjs[ci]);});
  });
  ((J.scenes&&J.scenes[J.scene||0]&&J.scenes[J.scene||0].nodes)||[]).forEach(i=>{
    if(nodeObjs[i])modelRoot.add(nodeObjs[i]);
  });
  /* Construire les SkinnedMesh / Mesh attachés aux nœuds */
  (J.nodes||[]).forEach((n,i)=>{
    if(n.mesh==null)return;
    const holder=nodeObjs[i];
    const sk=n.skin!=null&&J.skins?J.skins[n.skin]:null;
    const bones=[],invs=[],bNames=[];
    if(sk){
      const rawInv=sk.inverseBindMatrices!=null?readAccessor(J,bvs,sk.inverseBindMatrices,true):null;
      (sk.joints||[]).forEach((ji,bi)=>{
        bones.push(nodeObjs[ji]);
        bNames.push(nodeNames[ji]);
        const m4=new THREE.Matrix4();
        if(rawInv)m4.fromArray(rawInv,bi*16);
        invs.push(m4);
      });
    }
    J.meshes[n.mesh].primitives.forEach(p=>{
      if(p.mode!=null&&p.mode!==4)return;
      if(!p.attributes||p.attributes.POSITION==null)return;
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.BufferAttribute(readAccessor(J,bvs,p.attributes.POSITION,true),3));
      if(p.attributes.NORMAL!=null)g.setAttribute('normal',new THREE.BufferAttribute(readAccessor(J,bvs,p.attributes.NORMAL,true),3));
      if(p.attributes.TEXCOORD_0!=null)g.setAttribute('uv',new THREE.BufferAttribute(readAccessor(J,bvs,p.attributes.TEXCOORD_0,true),2));
      if(p.indices!=null){
        let ix=readAccessor(J,bvs,p.indices,false);
        if(ix instanceof Uint8Array||ix instanceof Int8Array)ix=new Uint16Array(ix);
        g.setIndex(new THREE.BufferAttribute(ix,1));
      }
      if(!p.attributes.NORMAL)g.computeVertexNormals();
      const mat=p.material!=null?mats[p.material]:def;
      if(sk&&p.attributes.JOINTS_0!=null&&p.attributes.WEIGHTS_0!=null){
        const jArr=readAccessor(J,bvs,p.attributes.JOINTS_0,false);
        const wArr=readAccessor(J,bvs,p.attributes.WEIGHTS_0,true);
        const jU16=jArr instanceof Uint16Array?jArr:new Uint16Array(jArr);
        g.setAttribute('skinIndex',new THREE.BufferAttribute(jU16,4));
        g.setAttribute('skinWeight',new THREE.BufferAttribute(wArr,4));
        const sm=new THREE.SkinnedMesh(g,mat);
        sm.userData.boneNames53=bNames;sm.userData.invBind53=invs;
        sm.castShadow=true;sm.receiveShadow=true;sm.frustumCulled=false;
        holder.add(sm);
        sm.bind(new THREE.Skeleton(bones,invs));
      }else{
        const m=new THREE.Mesh(g,mat);m.castShadow=true;m.receiveShadow=true;holder.add(m);
      }
    });
  });
  /* Normaliser la taille à la hauteur cible, pieds au sol (y = 0) */
  modelRoot.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(modelRoot);
  const sz=box.getSize(new THREE.Vector3()),ctr=box.getCenter(new THREE.Vector3());
  const wrap=new THREE.Group();
  const k=sz.y>0.01?(targetHeight||1.78)/sz.y:1;
  modelRoot.scale.setScalar(k);
  modelRoot.position.set(-ctr.x*k,-box.min.y*k,-ctr.z*k);
  wrap.add(modelRoot);
  /* Parser les clips d'animation (Idle, Walk, Run…) */
  const clips=[];
  (J.animations||[]).forEach(anim=>{
    const tracks=[];
    (anim.channels||[]).forEach(ch=>{
      const samp=anim.samplers[ch.sampler];if(!samp)return;
      const tName=nodeNames[ch.target.node];if(!tName)return;
      const times=readAccessor(J,bvs,samp.input,true);
      const vals=readAccessor(J,bvs,samp.output,true);
      if(!times||!vals||!times.length)return;
      if(ch.target.path==='translation')tracks.push(new THREE.VectorKeyframeTrack(tName+'.position',times,vals));
      else if(ch.target.path==='rotation')tracks.push(new THREE.QuaternionKeyframeTrack(tName+'.quaternion',times,vals));
      else if(ch.target.path==='scale')tracks.push(new THREE.VectorKeyframeTrack(tName+'.scale',times,vals));
    });
    if(tracks.length)clips.push(new THREE.AnimationClip(anim.name||'clip',-1,tracks));
  });
  return {root:wrap,clips};
}

const rigTpl={},rigPend={};
G.loadRiggedCharacter=function(id,targetHeight){
  const url=G.CHARACTERS[id];
  if(!url)return Promise.reject(new Error('personnage inconnu : '+id));
  const h=targetHeight||1.78,key=id+'|'+h.toFixed(2);
  if(rigTpl[key])return Promise.resolve(cloneRigged(rigTpl[key]));
  if(!rigPend[key]){
    rigPend[key]=(async()=>{
      const buf=await fetchBuf(url);
      return rigTpl[key]=parseRiggedGlb(buf,h);
    })().catch(e=>{delete rigPend[key];throw e;});
  }
  return rigPend[key].then(t=>cloneRigged(t));
};

G.tintCharacter=function(root,shirtHex,skinHex,pantsHex){
  root.traverse(o=>{
    if(!o.isMesh||!o.material||!o.material.name)return;
    const nm=o.material.name;
    let target=null;
    if(shirtHex!=null&&/^(tee|shirt|knit|suit|jacket|hivis)/i.test(nm))target=shirtHex;
    else if(pantsHex!=null&&/^(denim|leggings|cargo|tights)/i.test(nm))target=pantsHex;
    else if(skinHex!=null&&/^skin_/i.test(nm))target=skinHex;
    if(target!=null){
      if(!o.userData.ownMat53){o.material=o.material.clone();o.userData.ownMat53=1;}
      o.material.color.setHex(target);
    }
  });
};

G.golfTemplate=()=>G.load('golf76');
G.golf=color=>G.make('golf76',color);
})();
