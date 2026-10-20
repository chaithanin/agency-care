import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

/**
 * Real-time push gateway — แจ้ง client ให้ refetch เมื่อข้อมูลเปลี่ยน (live sync ข้ามเครื่อง)
 * ใช้ websocket transport อย่างเดียว (เลี่ยงปัญหา session-affinity ของ polling บน Cloud Run)
 */
@WebSocketGateway({ cors: { origin: true }, transports: ['websocket'] })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger('RealtimeGateway');
  @WebSocketServer() server!: Server;

  /**
   * Who is connected right now, counted per open socket — one person with a laptop and a phone is
   * two sockets and one online person, and closing one of them must not make them look away.
   *
   * This is held in memory on purpose and it is only true because the service runs on a single
   * instance (max-instances=1, for the same reason the socket adapter has no Redis). If that ever
   * changes, presence has to move with it or it will report only the people who happen to share an
   * instance with the asker — which is worse than not reporting it at all.
   */
  private readonly sockets = new Map<string, number>();

  constructor(private readonly jwt: JwtService) {}

  /** Whether this person has at least one live connection. */
  isOnline(userId: string): boolean {
    return (this.sockets.get(userId) ?? 0) > 0;
  }

  /** Of the people asked about, the ones connected right now. */
  onlineAmong(userIds: string[]): string[] {
    return userIds.filter((id) => this.isOnline(id));
  }

  handleDisconnect(client: Socket) {
    const id = client.data?.user?.sub as string | undefined;
    if (!id) return;
    const left = (this.sockets.get(id) ?? 1) - 1;
    if (left > 0) this.sockets.set(id, left);
    else this.sockets.delete(id);
  }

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
      if (payload?.sub) {
        client.join(`user:${payload.sub}`);
        this.sockets.set(payload.sub, (this.sockets.get(payload.sub) ?? 0) + 1);
      }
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
