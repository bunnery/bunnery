// A method guard decrypts before the pipes, and the reply transform it
// registers also encrypts what the exception filter answers.
// Run from packages/nest, whose tsconfig turns the decorator options on:
//   cd packages/nest && bun ../../docs/plans/encryption/evidence/nest-guard.ts
import "reflect-metadata";
import { BadRequestException, Body, Controller, HttpCode, Module, Post, UseGuards } from "@nestjs/common";
import type { CanActivate, ExecutionContext, PipeTransform } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { BunHttpAdapter } from "../../../../packages/nest/lib/BunHttpAdapter";
import { exportS, gopen, gseal, keyPair, nonceAt, recv, send } from "./node-crypto";

const kp = keyPair(), I = new TextEncoder().encode("app"), E = new Uint8Array(0), T = "application/vnd.bunnery.encrypted";
const order: string[] = [];
class Dec implements CanActivate {
  canActivate(x: ExecutionContext) {
    order.push("guard");
    const req: any = x.switchToHttp().getRequest(), res: any = x.switchToHttp().getResponse(), raw = req.buffer;
    const c = recv(kp, raw.subarray(0, 32), I);
    req.body = JSON.parse(gopen(c.key, nonceAt(c.nonce, 0), E, raw.subarray(32)).toString());
    res.addResponseTransform({ transform: (r: Response, { body }: any) => {
      const iv = crypto.getRandomValues(new Uint8Array(12)), headers = new Headers(r.headers);
      headers.set("content-type", T); headers.delete("content-length");
      return new Response(Buffer.concat([iv, gseal(exportS(c, "response"), iv, E, Buffer.from(body))]), { status: r.status, headers });
    } }, { first: true });
    return true;
  }
}
class P implements PipeTransform {
  transform(v: any) { order.push(`pipe:${v.card}`); if (v.card === "bad") throw new BadRequestException("card is bad"); return v; }
}
@Controller() class C { @Post("pay") @HttpCode(200) @UseGuards(new Dec()) pay(@Body(new P()) b: any) { return { last: b.card.slice(-4) }; } }
@Module({ controllers: [C] }) class M {}
const app = await NestFactory.create(M, new BunHttpAdapter() as any, { logger: false });
await app.listen(0);
const out: unknown[] = [];
for (const card of ["42424242", "bad"]) {
  const c = send(kp.raw, I);
  const r = await fetch(`${await app.getUrl()}/pay`, { method: "POST", headers: { "content-type": T }, body: Buffer.concat([c.enc, gseal(c.key, nonceAt(c.nonce, 0), E, Buffer.from(JSON.stringify({ card })))]) });
  const b = Buffer.from(await r.arrayBuffer());
  out.push([r.status, gopen(exportS(c, "response"), b.subarray(0, 12), E, b.subarray(12)).toString()]);
}
await app.close();
console.log(JSON.stringify({ order, out }));
