const fs=require('fs'),es=require('esbuild');
const js=es.buildSync({entryPoints:['src/app.js'],bundle:true,write:false,format:'iife',charset:'utf8'}).outputFiles[0].text;
fs.writeFileSync('index.html',fs.readFileSync('src/page.html','utf8').replace('/*APP*/',()=>js));
