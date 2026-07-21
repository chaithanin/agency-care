import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

/**
 * Real-time push gateway — แจ้ง client ให้ refetch เมื่อข้อมูลเปลี่ยน (live sync ข้ามเครื่อง)
 * ใช้ websocket transport อย่างเดียว (เลี่ยงปัญหา session-affinity ของ polling บน Cloud Run)
 */
@WebSocketGateway({ cors: { origin: true }, transports: ['websocket'] })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger('RealtimeGateway');
  @WebSocketServer() server!: Server;

  constructor(private readonly jwt: JwtService) {}

  handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string) || (client.handshake.query?.token as string);
      if (!token) {
        client.disconnect();
        return;
      }
      const payload = this.jwt.verify(token, { secret: process.env.JWT_ACCESS_SECRET });
      client.data.user = payload;
      // join per-user room → ใช้ยิง notification เฉพาะเจ้าตัว (balloon toast)
      if (payload?.sub) client.join(`user:${payload.sub}`);
      // join team room (ถ้ามี) เผื่อ scope การกระจายในอนาคต
      if (payload?.teamId) client.join(`team:${payload.teamId}`);
    } catch {
      // token ไม่ถูกต้อง → ตัดการเชื่อมต่อ (ไม่ให้ subscribe)
      client.disconnect();
    }
  }

  /**
   * กระจายสัญญาณ "ข้อมูลเปลี่ยน" ให้ทุก client ที่ต่ออยู่ → client ค่อย refetch ตาม resource
   * เรียกแบบ fire-and-forget เสมอ (ห้าม throw ให้ธุรกิจหลักพัง)
   */
  emitChange(resource: string, meta?: Record<string, unknown>) {
    try {
      this.server?.emit('data:changed', { resource, meta: meta ?? null, at: Date.now() });
    } catch (e) {
      this.logger.warn(`emitChange(${resource}) failed: ${(e as Error).message}`);
    }
  }

  /** ยิง event ให้เฉพาะ user คนเดียว (per-user room) — ใช้กับ balloon notification */
  emitToUser(userId: string, event: string, payload?: Record<string, unknown>) {
    try {
      this.server?.to(`user:${userId}`).emit(event, { ...(payload ?? {}), at: Date.now() });
    } catch (e) {
      this.logger.warn(`emitToUser(${event}) failed: ${(e as Error).message}`);
    }
  }
}
