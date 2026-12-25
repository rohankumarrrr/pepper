import { DurableObject } from 'cloudflare:workers';
import D1 from '../../api/stores/d1.js';
import Demo from '../../api/demo.js';

export class Live extends DurableObject {
  constructor(ctx, env) { super(ctx, env); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async withVersion(msg, demo) {
    try { return Object.assign(msg, { at: await (demo ? Demo.storeOn(this.env.DB) : new D1.D1Store(this.env.DB)).hubAt() }); } catch (e) { return msg; }
  }
  async fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const hello = JSON.parse(request.headers.get('x-pepper-hello') || '{"t":"hello"}');
    server.send(JSON.stringify(await this.withVersion(hello, request.headers.get('x-pepper-demo') === '1')));
    return new Response(null, { status: 101, webSocket: client });
  }
  async broadcast(msg, demo) {
    if (!this.ctx.getWebSockets().length) return 0;
    const pullEnded = msg.t === 'pull' && msg.state !== 'running';
    const s = JSON.stringify(msg.t === 'data' || pullEnded ? await this.withVersion(msg, demo) : msg);
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); sent++; } catch (e) {  } }
    return sent;
  }
  async open() { return this.ctx.getWebSockets().length; }
  webSocketMessage(ws, m) { if (m === 'ping') ws.send('pong'); }
  webSocketClose(ws, code, reason) { try { ws.close(code, reason); } catch (e) {  } }
}
