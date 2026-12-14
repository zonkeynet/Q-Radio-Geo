// Bounded HTTPS media sample with public DNS pinning and redirect validation.
import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { request } from 'node:https';
const denied=new BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]])denied.addSubnet(ip,bits,'ipv4');
for(const [ip,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]])denied.addSubnet(ip,bits,'ipv6');
const global6=new BlockList();global6.addSubnet('2000::',3,'ipv6');
export function publicIP(ip){const f=isIP(ip);return f===4?!denied.check(ip,'ipv4'):f===6&&global6.check(ip,'ipv6')&&!denied.check(ip,'ipv6');}
export function publicHttps(value){
 if(typeof value!=='string'||value.length>2048||/[\x00-\x20\\]/.test(value))return null;
 try{const u=new URL(value),h=u.hostname.toLowerCase().replace(/\.$/,'');
 if(u.protocol!=='https:'||u.username||u.password||isIP(h)||h.includes(':')||!h.includes('.')||/(^|\.)(localhost|local|internal|onion|garden)$/.test(h))return null;
 u.hash='';return u.href;}catch{return null;}
}
function publicLookup(host,opts,cb){
 lookup(host,{all:true,family:opts.family||0},(err,answers)=>{
 if(err)return cb(err);
 if(!answers.length||answers.some(a=>!publicIP(a.address)))return cb(new Error('Non-public DNS answer'));
 if(opts.all)return cb(null,answers);
 cb(null,answers[0].address,answers[0].family);
 });
}
export function mediaKind(buf){
 if(!Buffer.isBuffer(buf)||!buf.length)return null;
 const prefix=buf.toString('utf8',0,Math.min(buf.length,4096)).replace(/^\uFEFF/,'').trimStart();
 if(prefix.startsWith('#EXTM3U')&&/#EXT-X-(?:STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE):/.test(prefix))return 'hls';
 if(/^(?:<!doctype|<html|<\?xml|[\[{])/i.test(prefix))return null;
 if(['ID3','OggS','fLaC','RIFF','ADIF'].some(x=>buf.subarray(0,x.length).toString('ascii')===x)||buf.subarray(4,8).toString('ascii')==='ftyp')return 'audio';
 for(let i=0;i<Math.min(16,buf.length-1);i++)if(buf[i]===255&&(buf[i+1]&224)===224)return 'audio';
 return null;
}
export async function probeRadio(value,timeout=10000){
 const deadline=Date.now()+timeout;
 async function one(input,hops){
 const url=publicHttps(input),remaining=deadline-Date.now();
 if(!url||hops>3||remaining<=0)return {ok:false,reason:'unsafe URL, redirect limit or timeout'};
 return new Promise(resolve=>{
 let req,timer,settled=false;
 const finish=r=>{if(settled)return;settled=true;clearTimeout(timer);req?.destroy();resolve(r);};
 try{
 req=request(url,{method:'GET',agent:false,lookup:publicLookup,headers:{'User-Agent':'Q-Radio-Geo/1.0 media check','Icy-MetaData':'0',Accept:'audio/*, application/vnd.apple.mpegurl, application/ogg, */*;q=0.1'}},res=>{
 if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
 let next;try{next=new URL(res.headers.location,url).href;}catch{return finish({ok:false,reason:'invalid redirect'});}
 return finish({redirect:next});}
 if(res.statusCode!==200&&res.statusCode!==206)return finish({ok:false,reason:'HTTP '+res.statusCode});
 const type=String(res.headers['content-type']||'').toLowerCase();
 if(!/^(audio\/|application\/(?:ogg|octet-stream|x-mpegurl|vnd\.apple\.mpegurl)|video\/mp2t)/.test(type))return finish({ok:false,reason:'not media: '+type.slice(0,60)});
 const chunks=[];let n=0;
 const check=()=>{const kind=mediaKind(Buffer.concat(chunks));return kind?{ok:true,kind}:{ok:false,reason:'no recognised media sample'};};
 res.on('data',chunk=>{if(n<4096){const b=chunk.subarray(0,4096-n);chunks.push(b);n+=b.length;}const result=check();if(result.ok||n>=4096)finish(result);});
 res.on('end',()=>finish(check()));res.on('error',()=>finish({ok:false,reason:'response error'}));
 });
 req.on('error',e=>finish({ok:false,reason:String(e.code||e.message).slice(0,100)}));
 timer=setTimeout(()=>finish({ok:false,reason:'timeout'}),remaining);req.end();
 }catch(e){finish({ok:false,reason:String(e.message).slice(0,100)});}
 }).then(r=>r.redirect?one(r.redirect,hops+1):r);
 }return one(value,0);
}
