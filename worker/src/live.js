import { DurableObject } from 'cloudflare:workers';

export class Live extends DurableObject {
  async fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.send(request.headers.get('x-pepper-hello') || JSON.stringify({ t: 'hello' }));
    return new Response(null, { status: 101, webSocket: client });
  }
  async broadcast(msg) {
    const s = JSON.stringify(msg);
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); sent++; } catch (e) {  } }
    return sent;
  }
  async open() { return this.ctx.getWebSockets().length; }
  webSocketMessage(ws, m) { if (m === 'ping') ws.send('pong'); }
  webSocketClose(ws, code, reason) { try { ws.close(code, reason); } catch (e) {  } }
}
