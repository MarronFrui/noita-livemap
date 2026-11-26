import fs from "node:fs";
import { buildCavesField } from "../../generator/lib/caves-field.mjs";
import { loadBiomeConfig } from "../../generator/lib/biomes.mjs";
import { findNoitaDataDir } from "../../generator/lib/paths.mjs";
// usage: SEED=78633191|78633192 node this.mjs   (grids from src/research/out/oracle/ce-grids-2026-11-18/, copied from the CE dump dir)
const SEED=Number(process.env.SEED??78633191);
const D=new URL("../out/oracle/ce-grids-2026-11-18/",import.meta.url).pathname;
const dd=findNoitaDataDir(); const cfg=loadBiomeConfig(dd);
const files=fs.readdirSync(D).filter(f=>f.endsWith(`-${SEED}.f32`)).sort();
const names={1:"desert",2:"pyramid",3:"winter",4:"_EMPTY_"};
for(const f of files){
  const idx=+f.split("-")[1]; const b=fs.readFileSync(D+f);
  const g=new Float32Array(b.buffer,b.byteOffset,b.length/4);
  const def=[...cfg.biomes.values()].find(d=>d.name===names[idx]&&d.bitmapCaves);
  let carved=0,nz=0; for(const v of g){if(v<0.5)carved++; if(Math.abs(v-1)>1e-6)nz++;}
  console.log(f,"game: carved(<0.5)",carved,"non-1.0",nz,"def",!!def);
  if(!def)continue;
  for(const [lab,sp] of [["chain-off",0],["chain-on",undefined]]){
    const d={...def,bitmapCaves:{...def.bitmapCaves,...(sp===0?{spawnPercent:0}:{})}};
    const r=buildCavesField(dd,d,SEED);
    let eq=0,c=0,both=0,diff1=0;
    for(let i=0;i<g.length;i++){ if(Math.abs(r.field[i]-g[i])<1e-4)eq++; const a=r.field[i]<0.5,bb=g[i]<0.5; if(a)c++; if(a&&bb)both++; if(a!==bb)diff1++; }
    console.log("  ",lab,"exact",eq,(100*eq/g.length).toFixed(2)+"%","carved",c,"carved&game",both,"disagree",diff1,"sp",d.bitmapCaves.spawnPercent);
  }
}
