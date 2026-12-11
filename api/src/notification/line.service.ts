import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationGate } from '../notification-gate/notification-gate.service';

export interface LineFlexMessage {
  type: 'flex';
  altText: string;
  contents: object;
}

export interface LineTextMessage {
  type: 'text';
  text: string;
}

@Injectable()
export class LineService {
  private readonly logger = new Logger(LineService.name);
  private readonly baseUrl = 'https://api.line.me/v2/bot/message';

  // The gate is optional only so unit tests can build this service bare; in the app it is always there.
  constructor(private config: ConfigService, @Optional() private gate?: NotificationGate) {}

  get token(): string {
    return this.config.get<string>('LINE_CHANNEL_ACCESS_TOKEN') ?? '';
  }

  get enabled(): boolean {
    return !!this.token;
  }

  /** LINE OA identity — validates the token without sending a message. */
  async getBotInfo(): Promise<{ userId?: string; basicId?: string; displayName?: string; pictureUrl?: string; error?: string } | null> {
    if (!this.enabled) return null;
    try {
      const res = await fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: `Bearer ${this.token}` } });
      if (!res.ok) return { error: `HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}` };
      return (await res.json()) as { userId: string; basicId?: string; displayName?: string; pictureUrl?: string };
    } catch (err: unknown) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ดึงโปรไฟล์ LINE ของผู้ใช้ที่เป็นเพื่อนกับ bot (Messaging API)
  async getProfile(lineUserId: string): Promise<{ userId: string; displayName?: string; pictureUrl?: string } | null> {
    if (!this.enabled) return null;
    try {
      const res = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(lineUserId)}`, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
      if (!res.ok) {
        this.logger.warn(`LINE getProfile failed for ${lineUserId}: HTTP ${res.status}`);
        return null;
      }
      return (await res.json()) as { userId: string; displayName?: string; pictureUrl?: string };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`LINE getProfile error for ${lineUserId}: ${msg}`);
      return null;
    }
  }

  async pushText(lineUserId: string, text: string): Promise<boolean> {
    if (!this.enabled) {
      this.lastError.set(lineUserId, 'LINE_CHANNEL_ACCESS_TOKEN is not configured');
      return false;
    }
    return this.push(lineUserId, { type: 'text', text });
  }

  /**
   * The LINE test button — deliberately NOT stopped by the LINE master switch (owner, 2026-09-22):
   * it is the tool for checking whether LINE works at all.
   */
  async pushTestText(lineUserId: string, text: string): Promise<boolean> {
    if (!this.enabled) {
      this.lastError.set(lineUserId, 'LINE_CHANNEL_ACCESS_TOKEN is not configured');
      return false;
    }
    return this.push(lineUserId, { type: 'text', text }, true);
  }

  /**
   * A colleague's answer from one of the other LINE accounts on Settings, LINE accounts (2026-12-10),
   * with that account's own token. It goes through the same push as every other, so the LINE master
   * switch stops it too.
   */
  async pushTextWithToken(token: string, to: string, text: string): Promise<boolean> {
    if (!token) {
      this.lastError.set(to, 'The channel access token of this LINE account is not saved');
      return false;
    }
    return this.push(to, { type: 'text', text }, false, token);
  }

  /** A LINE text that belongs to a notification on the Notification Center page — sent only while it is on. */
  async pushTextFor(key: string, lineUserId: string, text: string): Promise<boolean> {
    if (this.gate && !(await this.gate.isOn(key))) return false;
    return this.pushText(lineUserId, text);
  }

  async pushFlex(lineUserId: string, altText: string, contents: object): Promise<boolean> {
    if (!this.enabled) {
      this.lastError.set(lineUserId, 'LINE_CHANNEL_ACCESS_TOKEN is not configured');
      return false;
    }
    return this.push(lineUserId, { type: 'flex', altText, contents });
  }

  /**
   * โควตาข้อความของ LINE OA — ใช้วินิจฉัยตอน push ได้ 429
   * type 'none' = ไม่จำกัด (paid), 'limited' = มีเพดาน (free plan 200/เดือน)
   */
  async quota(): Promise<{ enabled: boolean; type?: string; limit?: number | null; used?: number; remaining?: number | null; error?: string }> {
    if (!this.enabled) return { enabled: false, error: 'LINE_CHANNEL_ACCESS_TOKEN is not configured' };
    try {
      const headers = { Authorization: `Bearer ${this.token}` };
      const [qRes, cRes] = await Promise.all([
        fetch(`${this.baseUrl}/quota`, { headers }),
        fetch(`${this.baseUrl}/quota/consumption`, { headers }),
      ]);
      if (!qRes.ok) return { enabled: true, error: `HTTP ${qRes.status} ${(await qRes.text().catch(() => '')).slice(0, 200)}` };
      const q = (await qRes.json()) as { type?: string; value?: number };
      const c = cRes.ok ? ((await cRes.json()) as { totalUsage?: number }) : { totalUsage: undefined };
      const limit = q.type === 'limited' ? (q.value ?? null) : null;
      const used = c.totalUsage ?? 0;
      return { enabled: true, type: q.type, limit, used, remaining: limit === null ? null : Math.max(0, limit - used) };
    } catch (err: unknown) {
      return { enabled: true, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Why the last push to this recipient failed (owner, 2026-10-19: "แก้ errorMsg ให้บันทึกเหตุผล").
   *
   * Every failure was being stored as `status: 'failed'` with `errorMsg: null` — 130 of them in the
   * log, which says that something broke and nothing about what. The reason was already known here
   * and only written to the container log, where nobody reading the notification history can see
   * it.
   *
   * Keyed BY RECIPIENT rather than kept as one "last error" field, because channel fan-out runs
   * these in parallel: a single field would hand one recipient's reason to another's log row, and a
   * wrong reason is worse than none. Read once and cleared, so a stale reason cannot attach itself
   * to a later success.
   */
  private lastError = new Map<string, string>();

  /** Take and clear the reason the last push to this recipient failed. */
  takeLastError(lineUserId: string): string | undefined {
    const e = this.lastError.get(lineUserId);
    if (e !== undefined) this.lastError.delete(lineUserId);
    return e;
  }

  private async push(lineUserId: string, message: object, bypassMaster = false, token = this.token): Promise<boolean> {
    // the LINE master switch on the Notification Center page stops every push (pushText, pushFlex,
    // pushSmart — they all come through here)
    if (!bypassMaster && this.gate && !(await this.gate.channelOn('line'))) {
      // not a failure of LINE's: an administrator turned the channel off
      this.lastError.set(lineUserId, 'The LINE channel is switched off in Notification Center');
      return false;
    }
    try {
      const res = await fetch(`${this.baseUrl}/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ to: lineUserId, messages: [message] }),
      });
      if (!res.ok) {
        // LINE ใส่เหตุผลจริงไว้ใน body — 429 = โควตาข้อความรายเดือนหมด หรือยิงถี่เกินไป
        const body = await res.text().catch(() => '');
        const hint = res.status === 429
          ? ' — LINE OA monthly push quota is likely exhausted (free plan = 200 messages/month). Check the LINE Official Account Manager.'
          : '';
        this.logger.warn(`LINE push failed to ${lineUserId}: HTTP ${res.status} ${body.slice(0, 200)}${hint}`);
        this.lastError.set(lineUserId, `HTTP ${res.status} ${body.slice(0, 200)}${hint}`.slice(0, 500));
        return false;
      }
      this.lastError.delete(lineUserId);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`LINE push failed to ${lineUserId}: ${msg}`);
      this.lastError.set(lineUserId, msg.slice(0, 500));
      return false;
    }
  }

  // Build LINE Flex Bubble for sales daily brief
  buildSalesDailyBubble(params: {
    name: string;
    todayCount: number;
    overdueCount: number;
    completionPct: number;
    appUrl: string;
  }) {
    const { name, todayCount, overdueCount, completionPct, appUrl } = params;
    return {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'text', text: '📋 Daily Brief', weight: 'bold', color: '#ffffff', size: 'lg' }],
        backgroundColor: '#4F46E5', paddingAll: '16px',
      },
      body: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          { type: 'text', text: `Good Morning, ${name}`, weight: 'bold', size: 'md', color: '#111827' },
          { type: 'separator', margin: 'sm' },
          this._row('📅 Tasks Today', `${todayCount} tasks`, '#4F46E5'),
          this._row('⏳ Overdue', `${overdueCount} tasks`, overdueCount > 0 ? '#EF4444' : '#6B7280'),
          this._row('✅ Completion', `${completionPct}%`,
            completionPct >= 80 ? '#22C55E' : completionPct >= 50 ? '#F59E0B' : '#EF4444'),
        ],
      },
      footer: this._footer('👉 View Details', appUrl),
    };
  }

  // Build LINE Flex Bubble for closer/team
  buildTeamBubble(params: {
    teamName: string;
    totalTasks: number;
    overdueTotal: number;
    members: { name: string; overdue: number }[];
    appUrl: string;
    isEvening?: boolean;
  }) {
    const { teamName, totalTasks, overdueTotal, members, appUrl, isEvening } = params;
    const header = isEvening ? '🚨 Evening Escalation' : '📊 Team Summary';
    return {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'text', text: header, weight: 'bold', color: '#ffffff', size: 'lg' }],
        backgroundColor: isEvening ? '#EF4444' : '#0369A1', paddingAll: '16px',
      },
      body: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          { type: 'text', text: `Team: ${teamName}`, weight: 'bold', size: 'sm', color: '#374151' },
          this._row('📋 Total Tasks', `${totalTasks} tasks`, '#374151'),
          this._row('⏳ Overdue', `${overdueTotal} tasks`, overdueTotal > 0 ? '#EF4444' : '#6B7280'),
          { type: 'separator', margin: 'sm' },
          ...members.slice(0, 5).map((m) =>
            this._row(`• ${m.name}`, `${m.overdue} tasks`, m.overdue > 0 ? '#EF4444' : '#6B7280'),
          ),
        ],
      },
      footer: this._footer('👉 View Dashboard', appUrl),
    };
  }

  // Build LINE Flex Bubble for executive
  buildExecutiveBubble(params: {
    totalTasks: number;
    completed: number;
    overdue: number;
    overdueEmployees: number;
    teams: { name: string; overdue: number }[];
    appUrl: string;
    isEvening?: boolean;
  }) {
    const { totalTasks, completed, overdue, overdueEmployees, teams, appUrl, isEvening } = params;
    const header = isEvening ? '🚨 Evening Executive Report' : '📈 Executive Summary';
    return {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'text', text: header, weight: 'bold', color: '#ffffff', size: 'lg' }],
        backgroundColor: isEvening ? '#7C3AED' : '#047857', paddingAll: '16px',
      },
      body: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          this._row('📋 Total Tasks', `${totalTasks} tasks`, '#374151'),
          this._row('✅ Completed', `${completed} tasks`, '#22C55E'),
          this._row('⏳ Overdue', `${overdue} tasks`, overdue > 0 ? '#EF4444' : '#6B7280'),
          this._row('👥 Employees Overdue', `${overdueEmployees} people`, overdueEmployees > 0 ? '#EF4444' : '#6B7280'),
          { type: 'separator', margin: 'sm' },
          { type: 'text', text: 'By Team:', size: 'xs', color: '#6B7280' },
          ...teams.slice(0, 5).map((t) =>
            this._row(`• ${t.name}`, `${t.overdue} tasks`, t.overdue > 0 ? '#EF4444' : '#6B7280'),
          ),
        ],
      },
      footer: this._footer('👉 Executive Dashboard', appUrl),
    };
  }

  // Build AI-enriched daily message (with task prioritization)
  buildAIDailyBubble(params: {
    name: string;
    todayCount: number;
    overdueCount: number;
    topTasks: { title: string; time?: string | null }[];
    appUrl: string;
  }) {
    const { name, todayCount, overdueCount, topTasks, appUrl } = params;
    return {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'text', text: '🤖 AI Daily Brief', weight: 'bold', color: '#ffffff', size: 'lg' }],
        backgroundColor: '#7C3AED', paddingAll: '16px',
      },
      body: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          { type: 'text', text: `Good Morning, ${name}`, weight: 'bold', size: 'md', color: '#111827' },
          this._row('📅 Tasks Today', `${todayCount} tasks`, '#4F46E5'),
          overdueCount > 0
            ? this._row('⏳ Overdue', `${overdueCount} tasks`, '#EF4444')
            : null,
          { type: 'separator', margin: 'sm' },
          { type: 'text', text: '💡 AI Recommendations:', size: 'sm', weight: 'bold', color: '#374151' },
          ...topTasks.slice(0, 3).map((task, i) => ({
            type: 'text',
            text: `${i + 1}. ${task.title}${task.time ? ` (${task.time})` : ''}`,
            size: 'xs',
            color: '#4B5563',
            margin: 'xs',
          })),
        ].filter(Boolean) as object[],
      },
      footer: this._footer('👉 Open Dashboard', appUrl),
    };
  }

  /**
   * ส่งข้อความธรรมดาเป็น "การ์ดสวย" อัตโนมัติ — แปลง text ที่มีอยู่เป็น Flex card
   * โดยไม่ต้องเขียน bubble เอง: บรรทัดแรก = หัวการ์ด, บรรทัดที่เหลือ = เนื้อหา, บรรทัดที่มีลิงก์ = ปุ่ม
   * ถ้าแปลง/ส่งไม่สำเร็จ → fallback เป็น pushText เดิม (ไม่ทำให้ของเดิมพัง)
   */
  async pushSmart(lineUserId: string, text: string): Promise<boolean> {
    try {
      const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return false;

      const title = lines[0];
      const rest = lines.slice(1);

      // last line with a URL becomes the button
      const urlRe = /(https?:\/\/\S+)/;
      let url: string | undefined;
      let buttonLabel: string | undefined;
      const body: string[] = [];
      for (const l of rest) {
        const m = l.match(urlRe);
        if (m) {
          url = m[1];
          const label = l.replace(urlRe, '').replace(/[👉:\s]+$/g, '').trim();
          buttonLabel = label || '👉 Open';
        } else {
          body.push(l);
        }
      }

      // colour by intent (emoji in the title)
      const headerColor =
        /🚨|⚠️|❌/.test(title) ? '#EF4444'
          : /⏰|📌|⏳/.test(title) ? '#F59E0B'
            : /✅|🎉|👍/.test(title) ? '#22C55E'
              : /📢|📣/.test(title) ? '#7C3AED'
                : '#4F46E5';

      const bubble = this.buildCard({
        title,
        headerColor,
        // a short first body line reads better as the heading
        heading: body.length && body[0].length <= 60 ? body[0] : undefined,
        list: body.length && body[0].length <= 60 ? body.slice(1) : body,
        buttonLabel: url ? (buttonLabel ?? '👉 Open') : undefined,
        url,
      });
      const ok = await this.pushFlex(lineUserId, title.slice(0, 60), { type: 'carousel', contents: [bubble] });
      return ok || this.pushText(lineUserId, text);
    } catch {
      return this.pushText(lineUserId, text);
    }
  }

  /**
   * Generic Flex card — same look as the Daily Brief / Executive Summary cards.
   * ใช้ซ้ำได้กับทุกการแจ้งเตือน เพื่อให้หน้าตาสวยเหมือนกันทั้งระบบ
   */
  buildCard(params: {
    title: string;                 // header (white bold on colour)
    headerColor?: string;          // header background
    heading?: string;              // bold first line in body
    subheading?: string;           // small grey line under heading
    rows?: { label: string; value: string; color?: string }[];
    listTitle?: string;            // e.g. '💡 AI Recommendations:'
    list?: string[];               // bullet/detail lines
    buttonLabel?: string;
    url?: string;
    buttonColor?: string;
  }) {
    const {
      title, headerColor = '#4F46E5', heading, subheading, rows = [],
      listTitle, list = [], buttonLabel, url, buttonColor,
    } = params;

    const body: object[] = [];
    if (heading) body.push({ type: 'text', text: heading, weight: 'bold', size: 'md', color: '#111827', wrap: true });
    if (subheading) body.push({ type: 'text', text: subheading, size: 'xs', color: '#6B7280', wrap: true });
    if ((heading || subheading) && rows.length) body.push({ type: 'separator', margin: 'sm' });
    for (const r of rows) body.push(this._row(r.label, r.value, r.color ?? '#374151'));
    if (list.length) {
      if (rows.length) body.push({ type: 'separator', margin: 'sm' });
      if (listTitle) body.push({ type: 'text', text: listTitle, size: 'sm', weight: 'bold', color: '#374151' });
      for (const line of list.slice(0, 6)) {
        body.push({ type: 'text', text: line, size: 'xs', color: '#4B5563', margin: 'xs', wrap: true });
      }
    }

    return {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'text', text: title, weight: 'bold', color: '#ffffff', size: 'lg', wrap: true }],
        backgroundColor: headerColor, paddingAll: '16px',
      },
      body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: body },
      ...(buttonLabel && url ? { footer: this._footer(buttonLabel, url, buttonColor ?? headerColor) } : {}),
    };
  }

  private _row(label: string, value: string, color: string) {
    return {
      type: 'box', layout: 'horizontal', margin: 'xs',
      contents: [
        { type: 'text', text: label, size: 'sm', color: '#374151', flex: 4 },
        { type: 'text', text: value, size: 'sm', color, flex: 2, align: 'end', weight: 'bold' },
      ],
    };
  }

  private _footer(label: string, url: string, color = '#4F46E5') {
    return {
      type: 'box', layout: 'vertical',
      contents: [{
        type: 'button', style: 'primary', color, height: 'sm',
        action: { type: 'uri', label, uri: url },
      }],
      paddingAll: '12px',
    };
  }
}
