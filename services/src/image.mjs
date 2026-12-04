// Pure-JS image re-encoder used where sharp (native libvips) cannot run, e.g. Wasmer Edge.
// Decodes png/jpg/webp to raw pixels and re-encodes a clean PNG, which drops metadata and any
// appended or polyglot payload, like the sharp path does. Same pixel limit as service.mjs.
import {PNG} from 'pngjs';
import jpeg from 'jpeg-js';
let webpReady=false;
const MAX_PIXELS=20000000;
// QuickJS (Wasmer Edge) decodes roughly 0.13 MP/s, so the slow pure-JS path is capped lower there.
const JS_MAX_PIXELS=Number(process.env.IMAGE_JS_MAX_PIXELS||2500000);
function orientation(b){
 if(b[0]!==0xff||b[1]!==0xd8)return 1;
 let o=2;
 while(o+4<b.length&&b[o]===0xff){
  const m=b[o+1],len=b.readUInt16BE(o+2);
  if(m===0xda)break;
  if(m===0xe1&&b.toString('latin1',o+4,o+8)==='Exif'){
   const t=o+10,le=b.toString('latin1',t,t+2)==='II';
   const u16=p=>le?b.readUInt16LE(p):b.readUInt16BE(p),u32=p=>le?b.readUInt32LE(p):b.readUInt32BE(p);
   if(t+8>b.length)return 1;
   const ifd=t+u32(t+4);if(ifd+2>b.length)return 1;
   const n=u16(ifd);
   for(let i=0;i<n;i++){const e=ifd+2+i*12;if(e+12>b.length)break;if(u16(e)===0x0112){const v=u16(e+8);return v>=1&&v<=8?v:1;}}
   return 1;
  }
  o+=2+len;
 }
 return 1;
}
function orient(d,w,h,o){
 if(o===1)return{d,w,h};
 const sw=o>=5?h:w,sh=o>=5?w:h,out=Buffer.alloc(sw*sh*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let nx,ny;
  switch(o){case 2:nx=w-1-x;ny=y;break;case 3:nx=w-1-x;ny=h-1-y;break;case 4:nx=x;ny=h-1-y;break;
   case 5:nx=y;ny=x;break;case 6:nx=h-1-y;ny=x;break;case 7:nx=h-1-y;ny=w-1-x;break;default:nx=y;ny=w-1-x;}
  d.copy(out,(ny*sw+nx)*4,(y*w+x)*4,(y*w+x)*4+4);
 }
 return{d:out,w:sw,h:sh};
}
async function decode(bytes,ext){
 if(ext==='png'){
  const hdr=bytes.readUInt32BE(16)*bytes.readUInt32BE(20);
  if(!(hdr>0&&hdr<=JS_MAX_PIXELS))throw new Error('size');
  const p=PNG.sync.read(bytes);return{d:p.data,w:p.width,h:p.height};
 }
 if(ext==='jpg'||ext==='jpeg'){
  const r=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,maxResolutionInMP:JS_MAX_PIXELS/1e6,maxMemoryUsageInMB:512});
  return orient(Buffer.from(r.data.buffer,r.data.byteOffset,r.data.byteLength),r.width,r.height,orientation(bytes));
 }
 if(ext==='webp'){
  const {default:decodeWebp,init}=await import('@jsquash/webp/decode.js');
  if(!webpReady){
   const {readFile}=await import('node:fs/promises');
   const {createRequire}=await import('node:module');
   const p=createRequire(import.meta.url).resolve('@jsquash/webp/codec/dec/webp_dec.wasm');
   await init(await WebAssembly.compile(await readFile(p)));webpReady=true;
  }
  const i=await decodeWebp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  if(i.width*i.height>JS_MAX_PIXELS)throw new Error('size');
  return{d:Buffer.from(i.data.buffer,i.data.byteOffset,i.data.byteLength),w:i.width,h:i.height};
 }
 throw new Error('format');
}
export async function reencodePng(bytes,ext){
 const {d,w,h}=await decode(bytes,ext);
 if(!(w>0&&h>0&&w*h<=JS_MAX_PIXELS))throw new Error('size');
 const png=new PNG({width:w,height:h});d.copy(png.data);
 return PNG.sync.write(png);
}

// Fast PNG path: no pixel decode. Keeps only the image-defining chunks of the original file and
// drops everything else (text, EXIF, ICC, APNG frames, trailing bytes). IDAT is inflated with a hard
// size cap to prove the stream is valid and not a decompression bomb.
const KEEP=new Set(['IHDR','PLTE','tRNS','gAMA','cHRM','sRGB','IDAT','IEND']);
const CH={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]},SAMPLES={0:1,2:3,3:1,4:2,6:4};
export async function sanitizePng(bytes){
 const {inflateSync}=await import('node:zlib');
 if(bytes.length<45||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('png');
 const out=[bytes.subarray(0,8)],idat=[];let o=8,w=0,h=0,ct=0,bd=0,il=0,seenEnd=false,first=true;
 while(o+12<=bytes.length&&!seenEnd){
  const len=bytes.readUInt32BE(o),type=bytes.toString('latin1',o+4,o+8);
  if(len>0x7fffffff||o+12+len>bytes.length)throw new Error('png');
  if(first&&type!=='IHDR')throw new Error('png');
  if(type==='IHDR'){
   if(!first||len!==13)throw new Error('png');
   w=bytes.readUInt32BE(o+8);h=bytes.readUInt32BE(o+12);bd=bytes[o+16];ct=bytes[o+17];il=bytes[o+20];
   if(!(w>0&&h>0&&w*h<=MAX_PIXELS)||!CH[ct]?.includes(bd)||bytes[o+18]!==0||bytes[o+19]!==0||il>1)throw new Error('png');
  }
  first=false;
  if(KEEP.has(type)){out.push(bytes.subarray(o,o+12+len));if(type==='IDAT')idat.push(bytes.subarray(o+8,o+8+len));}
  if(type==='IEND')seenEnd=true;
  o+=12+len;
 }
 if(!seenEnd||!idat.length)throw new Error('png');
 const bpp=SAMPLES[ct]*bd;
 const rows=(ww,hh)=>ww>0&&hh>0?hh*(1+Math.ceil(ww*bpp/8)):0;
 let expected=rows(w,h);
 if(il){expected=0;const P=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];for(const[x0,y0,dx,dy]of P)expected+=rows(Math.ceil((w-x0)/dx),Math.ceil((h-y0)/dy));}
 const raw=inflateSync(Buffer.concat(idat),{maxOutputLength:expected+1});
 if(raw.length!==expected)throw new Error('png');
 return Buffer.concat(out);
}
