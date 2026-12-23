// Serve one self-contained file. Never forward requests to the workbench.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const crypto=require('node:crypto'),http=require('node:http'),https=require('node:https')
const work=path.join(__dirname,'build-tools/p07')
fs.mkdirSync(work,{recursive:true})
const home=path.join(work,'手机访问.html')
const marker=path.join(work,'phone-stop')
if(process.argv.includes('--stop')){
 fs.writeFileSync(marker,'stop')
 process.exit(0)
}
const qr=require(require.resolve('qrcode',{paths:[__dirname,path.join(work,'lan')]}))
function openPage(){
 require('node:child_process').execFile('explorer.exe',[home],{windowsHide:true})
}
const adapters=Object.values(os.networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal&&/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
const nic=adapters.find(a=>a.address===process.env.TINGPU_LAN_IP)||(!process.env.TINGPU_LAN_IP&&adapters.length===1&&adapters[0])
if(!nic)throw Error('请用 TINGPU_LAN_IP 选择当前家庭局域网 IPv4 地址。')
const ip=nic.address,port=54216
const file=path.join(__dirname,'dist/v0.7/听谱练习室.html')
const key='/'+crypto.randomBytes(18).toString('hex')
const secure=!!(process.env.TINGPU_CERT||process.env.TINGPU_KEY)
const url=(secure?'https':'http')+'://'+ip+':'+port+key
const subnet=x=>x.split('.').map((n,i)=>n&nic.netmask.split('.')[i]).join('.')
function serve(req,res){
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('X-Frame-Options','DENY')
 if(req.headers.host!==ip+':'+port||req.method!=='GET'||req.url!==key||subnet(req.socket.remoteAddress)!==subnet(ip)){
  res.writeHead(404);res.end();return
 }
 fs.readFile(file,(error,data)=>{
  if(error){res.writeHead(503);res.end();return}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
  res.end(data)
 })
}
const server=secure?https.createServer({cert:fs.readFileSync(process.env.TINGPU_CERT),key:fs.readFileSync(process.env.TINGPU_KEY)},serve):http.createServer(serve)
server.listen(port,ip,async()=>{
 const svg=await qr.toString(url,{type:'svg',width:256})
 const started=Date.now()
 fs.writeFileSync(home,`<!doctype html><meta charset="utf-8"><title>听谱 · 手机访问</title>
 <style>body{font:17px/1.7 system-ui;color:#22345b;background:#eef2fb;text-align:center}main{margin:7vh auto;max-width:610px;background:white;padding:30px;border-radius:24px}a{color:#3654d1;overflow-wrap:anywhere}</style>
 <main><h1>听谱 · 手机练习室</h1>手机连同一家庭网络，扫码后用浏览器打开<br>${svg}<br><a href="${url}">${url}</a>
 <p>${secure?'请使用信任此证书的设备。':'普通 HTTP 可读谱和打拍。麦克风请使用电脑本地版或受信任的 HTTPS。'}</p>
 仅分享练习页。双击桌面「停止手机访问」即可停止。<br>每次重新启动后请重新扫码。</main>`)
 fs.writeFileSync(path.join(work,'手机扫码.png'),await qr.toBuffer(url,{width:360}))
 const timer=setInterval(()=>{
  if((fs.statSync(marker,{throwIfNoEntry:false})?.mtimeMs||0)>started){
   clearInterval(timer);server.close();server.closeAllConnections()
  }
 },1000)
 if(process.argv.includes('--open'))openPage()
})
server.on('error',e=>{
 if(e.code==='EADDRINUSE'&&process.argv.includes('--open')&&fs.existsSync(home)&&fs.readFileSync(home,'utf8').includes(ip+':'+port+'/'))openPage()
 else{console.error(e.code);process.exitCode=1}
})