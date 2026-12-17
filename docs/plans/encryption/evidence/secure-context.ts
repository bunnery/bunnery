const v = new Bun.WebView({ backend: "chrome", width: 400, height: 300 } as any);
const srv = Bun.serve({ port: 0, hostname: "0.0.0.0", fetch: () => new Response("<h1>x</h1>", { headers: { "content-type": "text/html" } }) });
const js = `(async()=>{const r={ua:navigator.userAgent.match(/Chrome\\/\\d+/)?.[0],secure:isSecureContext,subtle:!!crypto.subtle};for(const [n,a,u] of [["X25519",{name:"X25519"},["deriveBits"]],["P-256",{name:"ECDH",namedCurve:"P-256"},["deriveBits"]],["ML-KEM-768",{name:"ML-KEM-768"},["encapsulateBits","decapsulateBits"]]])try{await crypto.subtle.generateKey(a,true,u);r[n]=1}catch(e){r[n]=String(e.name)}return JSON.stringify(r)})()`;
const ip = Object.values(require("os").networkInterfaces()).flat().find((i: any) => i.family === "IPv4" && !i.internal) as any;
for (const h of ["localhost", ip?.address]) { if (!h) continue; await v.navigate(`http://${h}:${srv.port}/`); console.log(h === "localhost" ? h : "lan-ip http", await v.evaluate(js)); }
v.close(); srv.stop(true);
