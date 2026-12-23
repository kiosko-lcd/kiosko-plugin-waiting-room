/**
 * Painting the call display. The rule above all: the identifier and the
 * destination are never cut. They shrink, or the destination takes a second
 * line, and only as a last resort get smaller than readable: a cut "A-04…"
 * sends a patient to the wrong door. What is cut when it must be: the
 * service, the note and the time, which are only help.
 */
import { drawEmpty, drawMore, listLayout, type Box, type Graphics, type ListLayout, type ListPlan, type ListSpec, type RenderContext } from '@kiosko/sdk';
import { isFresh, maskId, type Call } from './calls.ts';
import { both, type Second } from './i18n.ts';
import { GO_TO, NOT_SET_UP, NOW_CALLING, RECENT_CALLS, WAIT, nthCall } from './labels.ts';

type Ctx = RenderContext<unknown, unknown>;
type Kit = Ctx['kit'];

export interface Look {
  highlightMs: number;
  showService: boolean;
  showNotes: boolean;
  showNames: boolean;
  maskIds: boolean;
  idChars: number;
  secondLanguage: Second;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const CJK = /[⺀-鿿豈-﫿＀-￯　-〿]/;

/** Words to wrap by; Chinese, Japanese and Korean by character. */
export function tokens(text: string): string[] {
  return text.match(/[⺀-鿿豈-﫿＀-￯　-〿]|[^\s⺀-鿿豈-﫿＀-￯　-〿]+/g) ?? [];
}

/** The text in lines of at most `maxW`, breaking only between words: null when a word alone is wider. */
export function wrapWhole(g: Graphics, kit: Kit, text: string, maxW: number, font: { size: number; family: string }): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const tok of tokens(text)) {
    const sep = line && !CJK.test(line.at(-1)!) && !CJK.test(tok[0]!) ? ' ' : '';
    const candidate = line + sep + tok;
    if (kit.measureTracked(g, candidate, font) <= maxW) {
      line = candidate;
      continue;
    }
    if (!line || kit.measureTracked(g, tok, font) > maxW) return null;
    lines.push(line);
    line = tok;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The largest size, between `min` and `start`, at which the whole text fits
 * the box in at most `maxLines` lines. If none does, one line as small as it
 * takes to fit, even under `min`: never cut.
 */
export function fitWhole(g: Graphics, kit: Kit, text: string, box: { w: number; h: number }, o: { family: string; start: number; min: number; maxLines: number; lineH?: number }): { size: number; lines: string[] } {
  const lineH = o.lineH ?? 1.12;
  const ok = (s: number) => {
    const lines = wrapWhole(g, kit, text, box.w, { size: s, family: o.family });
    return lines && lines.length <= o.maxLines && lines.length * s * lineH <= box.h ? lines : null;
  };
  const largest = (maxLines: number) => {
    const fits = (s: number) => {
      const lines = ok(s);
      return lines && lines.length <= maxLines ? lines : null;
    };
    let lo = Math.max(1, Math.floor(o.min));
    let hi = Math.max(lo, Math.floor(o.start));
    if (!fits(lo)) return null;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(mid)) lo = mid;
      else hi = mid - 1;
    }
    return { size: lo, lines: fits(lo)! };
  };
  // One line reads best ("Room 3", not "Room" over "3"): more lines only when they make it much bigger.
  const one = largest(1);
  const more = o.maxLines > 1 ? largest(o.maxLines) : null;
  if (one && (!more || more.size < one.size * 1.3)) return one;
  if (more) return more;
  return { size: fitLine(g, kit, text, box.w, { size: Math.min(o.min, box.h / lineH), family: o.family }), lines: [text] };
}

/** The size at which one line fits `maxW`: `font.size` if it does, smaller if not, never cut (down to 4 px). */
export function fitLine(g: Graphics, kit: Kit, text: string, maxW: number, font: { size: number; family: string }): number {
  const w = kit.measureTracked(g, text, font);
  if (w <= maxW) return font.size;
  let s = Math.max(4, Math.floor((font.size * maxW) / Math.max(1, w)));
  while (s > 4 && kit.measureTracked(g, text, { ...font, size: s }) > maxW) s--;
  return s;
}

/** The highlight's strength while a new call is announced: 1 at rest, dipping three times, smoothly (at most 1 Hz: WCAG 2.3.1). */
export const pulseAt = (t: number) => 1 - 0.65 * Math.sin(Math.PI * 3 * t) ** 2;

/** A rounded panel inside `box`, `inset` in from its edges (half the frame's width, so the frame stays inside). */
function panel(g: Graphics, box: { x: number; y: number; w: number; h: number }, r: number, inset = 1) {
  const x = box.x + inset;
  const y = box.y + inset;
  const w = box.w - inset * 2;
  const h = box.h - inset * 2;
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** An arrow pointing right, centred at (cx, cy), `s` wide. */
function arrow(g: Graphics, cx: number, cy: number, s: number, color: string) {
  g.save();
  g.strokeStyle = color;
  g.lineWidth = Math.max(2, s * 0.13);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(cx - s / 2, cy);
  g.lineTo(cx + s / 2, cy);
  g.moveTo(cx + s / 2 - s * 0.32, cy - s * 0.32);
  g.lineTo(cx + s / 2, cy);
  g.lineTo(cx + s / 2 - s * 0.32, cy + s * 0.32);
  g.stroke();
  g.restore();
}

/** What a call's identifier looks like on this screen. */
export const idShown = (c: Call, look: Look) => (look.maskIds ? maskId(c.id, look.idChars) : c.id);

/** The small line under a call: its service, its note and (only if allowed) a name. */
export function detailOf(c: Call, look: Look): string {
  return [look.showNames ? c.name : undefined, look.showService ? c.service : undefined, look.showNotes ? c.note : undefined].filter(Boolean).join(' · ');
}

/** The latest call, huge: the identifier, an arrow and where to go; while fresh, framed and lit. */
export function paintNow(g: Graphics, ctx: Ctx, call: Call, look: Look): void {
  const { box, theme, kit, now } = ctx;
  const c = theme.colors;
  const bold = theme.fonts.sansBold;
  const fresh = isFresh(call, now, look.highlightMs);
  const strength = fresh ? (ctx.anim ? pulseAt(ctx.anim.t) : 1) : 0;
  const short = Math.min(box.w, box.h);

  // The panel: lit and framed in the accent colour while the call is new, quiet after.
  const frameW = Math.max(2, short * 0.014);
  panel(g, box, short * 0.05, frameW / 2 + 0.5);
  g.fillStyle = c.surface;
  g.fill();
  if (strength > 0) {
    g.save();
    g.globalAlpha = 0.1 + 0.18 * strength;
    g.fillStyle = c.accent;
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = frameW * (0.55 + 0.45 * strength);
    g.strokeStyle = c.accent;
    g.stroke();
    g.restore();
  } else {
    g.lineWidth = 1;
    g.strokeStyle = c.surfaceEdge;
    g.stroke();
  }

  const pad = Math.max(6, Math.round(short * 0.07));
  const inner = { x: box.x + pad, y: box.y + pad * 0.8, w: box.w - pad * 2, h: box.h - pad * 1.6 };

  // Header: "Now calling" (and in the second language), a dot while it is new, "2nd call" when it is one.
  const hs = clamp(Math.round(Math.min(inner.h * 0.1, inner.w * 0.05)), 9, Math.max(40, inner.h * 0.06));
  const head = { size: hs, family: bold, tracking: hs * 0.06 };
  const label = both(NOW_CALLING, ctx.t, ctx.locale, look.secondLanguage);
  let hx = inner.x;
  const hy = inner.y + hs;
  if (fresh) {
    g.fillStyle = c.accent;
    g.globalAlpha = 0.45 + 0.55 * strength;
    g.beginPath();
    g.arc(hx + hs * 0.35, hy - hs * 0.36, hs * 0.3, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    hx += hs * 1.05;
  }
  let badge = '';
  if (call.count >= 2) {
    const second = look.secondLanguage !== 'none' ? nthCall(call.count, look.secondLanguage) : '';
    const first = nthCall(call.count, ctx.locale);
    badge = second && second !== first ? `${first} · ${second}` : first;
  }
  const badgeW = badge ? kit.measureTracked(g, badge, head) : 0;
  if (badge && badgeW > inner.w * 0.5) badge = nthCall(call.count, ctx.locale);
  const badgeRoom = badge ? kit.measureTracked(g, badge, head) + hs : 0;
  const room = inner.x + inner.w - hx - badgeRoom;
  // Measured as it is painted, in capitals: both languages if they fit beside the badge, else the screen's alone.
  const upper = (s: string) => s.toLocaleUpperCase(ctx.locale);
  const pair = label.second ? `${upper(label.first)} · ${upper(label.second)}` : '';
  const title = pair && kit.measureTracked(g, pair, head) <= room ? pair : upper(label.first);
  kit.drawTracked(g, kit.truncate(g, title, Math.max(10, room), head), hx, hy, { ...head, color: fresh ? c.accent : c.inkDim });
  if (badge) kit.drawTracked(g, badge, inner.x + inner.w, hy, { ...head, color: c.warn, align: 'right' });

  // Footer: the service, the note, a name if allowed: help, cut if it must be.
  const detail = detailOf(call, look);
  const fs = clamp(Math.round(hs * 1.05), 9, Math.max(28, inner.h * 0.04));
  const footH = detail ? fs * 1.6 : 0;
  const top = inner.y + hs * 1.75;
  const bodyH = Math.max(10, inner.y + inner.h - footH - top);
  const id = idShown(call, look);
  const go = both(GO_TO, ctx.t, ctx.locale, look.secondLanguage);
  const goText = go.second ? `${go.first} · ${go.second}` : go.first;

  if (inner.w / bodyH >= 2.3) {
    // A strip: the identifier, an arrow, the destination, side by side.
    const idW = inner.w * 0.4;
    const idSize = fitLine(g, kit, id, idW, { size: Math.round(bodyH * 0.78), family: bold });
    kit.drawTracked(g, id, inner.x, top + bodyH / 2 + idSize * 0.36, { size: idSize, family: bold, color: c.ink });
    const aw = Math.min(bodyH * 0.34, inner.w * 0.07);
    const ax = inner.x + Math.min(idW, kit.measureTracked(g, id, { size: idSize, family: bold })) + pad * 0.6 + aw / 2;
    arrow(g, ax, top + bodyH / 2, aw, c.accent);
    const dx = ax + aw / 2 + pad * 0.6;
    const dw = inner.x + inner.w - dx;
    const gs = clamp(Math.round(bodyH * 0.13), 9, 32);
    const goSize = { size: gs, family: theme.fonts.sans };
    kit.drawTracked(g, kit.truncate(g, goText, dw, goSize), dx, top + gs, { ...goSize, color: c.inkDim });
    const area = { w: dw, h: bodyH - gs * 1.45 };
    const fit = fitWhole(g, kit, call.to, area, { family: bold, start: Math.round(bodyH * 0.6), min: 10, maxLines: 2 });
    const lh = fit.size * 1.12;
    let y = top + gs * 1.45 + (area.h - lh * fit.lines.length) / 2 + fit.size * 0.86;
    for (const line of fit.lines) {
      kit.drawTracked(g, line, dx, y, { size: fit.size, family: bold, color: c.ink });
      y += lh;
    }
  } else {
    // Square, upright, a TV: the identifier on top, then "please go to" and the destination, centred.
    const cx = inner.x + inner.w / 2;
    const idH = bodyH * 0.46;
    const idSize = fitLine(g, kit, id, inner.w, { size: Math.round(idH * 0.86), family: bold });
    kit.drawTracked(g, id, cx, top + idH / 2 + idSize * 0.36, { size: idSize, family: bold, color: c.ink, align: 'center' });
    const gs = clamp(Math.round(Math.min(bodyH * 0.075, inner.w * 0.06)), 9, Math.max(38, inner.h * 0.05));
    const goSize = { size: gs, family: theme.fonts.sans };
    const goY = top + idH + gs * 0.9;
    // The arrow and the words as one line, centred, inside the box.
    const aw = gs * 1.1;
    const gap = gs * 0.45;
    const goLine = kit.truncate(g, goText, Math.max(gs, inner.w - aw - gap), goSize);
    const lineW = aw + gap + kit.measureTracked(g, goLine, goSize);
    const lx = Math.max(inner.x, cx - lineW / 2);
    arrow(g, lx + aw / 2, goY - gs * 0.34, aw, c.accent);
    kit.drawTracked(g, goLine, lx + aw + gap, goY, { ...goSize, color: c.inkDim });
    const area = { w: inner.w, h: bodyH - idH - gs * 1.5 };
    const fit = fitWhole(g, kit, call.to, area, { family: bold, start: Math.round(area.h * 0.62), min: 10, maxLines: 2 });
    const lh = fit.size * 1.12;
    let y = goY + gs * 0.6 + (area.h - lh * fit.lines.length) / 2 + fit.size * 0.86;
    for (const line of fit.lines) {
      kit.drawTracked(g, line, cx, y, { size: fit.size, family: bold, color: c.ink, align: 'center' });
      y += lh;
    }
  }
  if (detail) {
    const font = { size: fs, family: theme.fonts.sans };
    const text = kit.truncate(g, detail, inner.w, font);
    const wideLayout = inner.w / bodyH >= 2.3;
    kit.drawTracked(g, text, wideLayout ? inner.x : inner.x + inner.w / 2, inner.y + inner.h - fs * 0.35, { ...font, color: c.inkDim, ...(wideLayout ? {} : { align: 'center' as const }) });
  }
}

/** No calls: a calm word to whoever waits (in both languages), and, if nothing can bring calls yet, how to set it up. */
export function paintWaiting(g: Graphics, ctx: Ctx, look: Look, setUp: { ok: boolean; pushName: string }): void {
  const { box, theme, kit } = ctx;
  const c = theme.colors;
  const short = Math.min(box.w, box.h);
  panel(g, box, short * 0.05);
  g.fillStyle = c.surface;
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = c.surfaceEdge;
  g.stroke();
  const pad = Math.max(6, Math.round(short * 0.08));
  const inner = { x: box.x + pad, y: box.y + pad, w: box.w - pad * 2, h: box.h - pad * 2 };
  const words = both(WAIT, ctx.t, ctx.locale, look.secondLanguage);
  const hintH = setUp.ok ? 0 : inner.h * 0.28;
  const area = { w: inner.w, h: (inner.h - hintH) * (words.second ? 0.62 : 1) };
  const fit = fitWhole(g, kit, words.first, area, { family: theme.fonts.sans, start: Math.round(Math.min(area.h * 0.4, inner.w * 0.07)), min: 9, maxLines: 3 });
  const second = words.second ? fitWhole(g, kit, words.second, { w: inner.w, h: (inner.h - hintH) * 0.34 }, { family: theme.fonts.sans, start: Math.round(fit.size * 0.7), min: 8, maxLines: 2 }) : null;
  const lines = [...fit.lines.map((text) => ({ text, size: fit.size, color: c.inkDim })), ...(second?.lines.map((text) => ({ text, size: second.size, color: c.inkFaint })) ?? [])];
  const total = lines.reduce((s, l) => s + l.size * 1.25, 0);
  let y = inner.y + (inner.h - hintH - total) / 2;
  for (const l of lines) {
    y += l.size * 1.25;
    kit.drawTracked(g, l.text, inner.x + inner.w / 2, y - l.size * 0.25, { size: l.size, family: theme.fonts.sans, color: l.color, align: 'center' });
  }
  if (!setUp.ok) {
    const hs = clamp(Math.round(hintH * 0.24), 8, 16);
    const font = { size: hs, family: theme.fonts.sans };
    const hint = ctx.t(NOT_SET_UP).replace('{name}', setUp.pushName);
    let hy = inner.y + inner.h - hintH + hs;
    for (const line of kit.wrapLines(g, hint, inner.w, 3, font)) {
      kit.drawTracked(g, line, inner.x + inner.w / 2, hy, { ...font, color: c.inkFaint, align: 'center' });
      hy += hs * 1.3;
    }
  }
}

/** One column of a list: its box, its rows and the first item in them. */
export interface ListColumn {
  box: Box;
  plan: ListPlan;
  from: number;
}

/**
 * `listLayout` in one column or, in a tile much wider than tall, in two side
 * by side if that makes the rows taller or shows more items. "+N more" goes
 * under the second. A number of rows set by the user stays in one column.
 */
export function listColumns<L extends ListLayout>(box: Box, count: number, options: { rows?: number; layout?: string }, spec: ListSpec<L>): ListColumn[] {
  const one = listLayout(box, count, options, spec);
  const single = [{ box, plan: one, from: 0 }];
  if (options.rows || box.w < 1000 || box.w < box.h * 2.5) return single;
  const left = { ...box, w: box.w * 0.485 };
  const plan = listLayout(left, Math.ceil(count / 2), options, spec);
  const rest = count - plan.shown;
  const shown = Math.min(rest, plan.shown);
  if (shown < 1 || (plan.rowH <= one.rowH * 1.2 && plan.shown + shown <= one.shown)) return single;
  const dx = box.w - left.w;
  const right = { ...plan, rows: plan.rows.slice(0, shown).map((r) => ({ ...r, x: r.x + dx })), shown, hidden: rest - shown, more: plan.more && { ...plan.more, x: plan.more.x + dx } };
  return [
    { box: left, plan: { ...plan, hidden: 0, more: null }, from: 0 },
    { box: { ...left, x: box.x + dx }, plan: right, from: plan.shown },
  ];
}

/**
 * The recent calls, one a row: identifier, arrow, destination (never cut), and the time. Every
 * row at one size: the one a long destination needs, so no row looks smaller than the others.
 * The newest is marked, unless the latest call is left out (`hideLatest`: a "Now calling" tile
 * beside it shows that one, and the first row here is an earlier call). With `showHeading`, a
 * heading like the big tile's ("Recent calls", in two languages if the screen has them).
 */
export function paintRecent(g: Graphics, ctx: Ctx & { options: { rows?: number; layout?: string; hideLatest?: boolean; showHeading?: boolean } }, calls: Call[], look: Look, empty: string): void {
  const { theme, kit, now } = ctx;
  const c = theme.colors;
  let box = ctx.box;
  if (ctx.options.showHeading) {
    const hs = clamp(Math.round(Math.min(box.h * 0.07, box.w * 0.06)), 9, 30);
    const head = { size: hs, family: theme.fonts.sansBold, tracking: hs * 0.06 };
    const label = both(RECENT_CALLS, ctx.t, ctx.locale, look.secondLanguage);
    const upper = (s: string) => s.toLocaleUpperCase(ctx.locale);
    const pair = label.second ? `${upper(label.first)} · ${upper(label.second)}` : '';
    const title = pair && kit.measureTracked(g, pair, head) <= box.w ? pair : upper(label.first);
    kit.drawTracked(g, kit.truncate(g, title, box.w, head), box.x, box.y + hs, { ...head, color: c.inkDim });
    const used = Math.round(hs * 1.9);
    box = { ...box, y: box.y + used, h: Math.max(10, box.h - used) };
  }
  if (!calls.length) return drawEmpty(g, { ...ctx, box }, empty);
  const columns = listColumns(box, calls.length, ctx.options, {
    sizes: { 'one-line': { min: 24, max: 64 }, detailed: { min: 44, max: 112 } },
    auto: (b, n) => (b.h / n >= 58 && b.w >= 260 ? 'detailed' : 'one-line'),
  });
  const plan = columns[0]!.plan;
  box = columns[0]!.box;
  const ts = plan.textSize;
  const bold = theme.fonts.sansBold;
  const sans = theme.fonts.sans;
  const markNewest = !ctx.options.hideLatest;
  const markW = Math.max(3, Math.round(ts * 0.18));
  // Room for the mark on the left only if there is one: without it, the rows line up with the heading.
  const x0 = box.x + (markNewest ? markW + Math.round(ts * 0.45) : 0);
  const rows = calls.slice(0, columns.reduce((n, col) => n + col.plan.shown, 0));
  const shownIds = rows.map((cl) => idShown(cl, look));
  const idW = Math.min(box.w * 0.4, Math.max(...shownIds.map((id) => kit.measureTracked(g, id, { size: ts, family: bold }))));
  const detailed = plan.layout === 'detailed';
  const right = box.x + box.w;
  const aw = ts * 0.8;
  const timeFont = { size: Math.round(ts * 0.78), family: sans };
  const smallest = (sizes: number[]) => Math.min(...sizes);
  /** Every row of every column, each column drawn as if it were the first one; then "+N more". */
  const eachRow = (paint: (row: Box, i: number) => void) => {
    for (const col of columns) {
      g.save();
      g.translate(col.box.x - box.x, 0);
      col.plan.rows.forEach((row, i) => paint(row, col.from + i));
      g.restore();
      drawMore(g, ctx, col.plan, { indent: x0 - box.x });
    }
  };

  // Too narrow for the destination beside the identifier: it goes under it, the whole width. Then
  // every identifier at one size and every destination at one size.
  if (right - (x0 + idW + ts * 0.7 + aw) < Math.max(ts * 4, box.w * 0.35)) {
    const base = Math.min(ts, plan.rowH * 0.4);
    const idSize = smallest(shownIds.map((id) => fitLine(g, kit, id, right - x0, { size: base, family: bold })));
    const small = base * 0.8;
    const dx = x0 + small * 1.1;
    const toSize = smallest(rows.map((cl) => fitLine(g, kit, cl.to, right - dx, { size: base, family: bold })));
    eachRow((row, i) => {
      const call = rows[i]!;
      const newest = markNewest && i === 0;
      const fresh = isFresh(call, now, look.highlightMs);
      if (newest) {
        g.fillStyle = fresh ? c.accent : c.inkDim;
        g.fillRect(box.x, row.y + row.h * 0.18, markW, row.h * 0.64);
      }
      kit.drawTracked(g, shownIds[i]!, x0, row.y + row.h * 0.44, { size: idSize, family: bold, color: c.ink });
      const y2 = row.y + row.h * 0.88;
      arrow(g, x0 + small * 0.4, y2 - small * 0.34, small * 0.8, newest && fresh ? c.accent : c.inkFaint);
      kit.drawTracked(g, call.to, dx, y2, { size: toSize, family: bold, color: newest ? c.ink : c.inkDim });
    });
    return;
  }

  const idSize = smallest(shownIds.map((id) => fitLine(g, kit, id, idW, { size: ts, family: bold })));
  const ax = x0 + idW + ts * 0.35 + aw / 2;
  const dx = ax + aw / 2 + ts * 0.35;
  const times = rows.map((cl) => ctx.fmt.time(cl.at));
  const timeW = Math.max(...times.map((tm) => kit.measureTracked(g, tm, timeFont))) + ts * 0.5;
  // The destination first: the times step aside (all of them) before the destinations shrink much.
  const fitAll = (room: number) => smallest(rows.map((cl) => fitLine(g, kit, cl.to, room, { size: ts, family: bold })));
  // In a detailed row they have the second line to go to, so they step aside sooner.
  let showTime = true;
  let toSize = fitAll(right - dx - timeW);
  if (toSize < ts * (detailed ? 0.95 : 0.8)) {
    showTime = false;
    toSize = fitAll(right - dx);
  }
  eachRow((row, i) => {
    const call = rows[i]!;
    const newest = markNewest && i === 0;
    const fresh = isFresh(call, now, look.highlightMs);
    if (newest) {
      g.fillStyle = fresh ? c.accent : c.inkDim;
      g.fillRect(box.x, row.y + row.h * 0.18, markW, row.h * 0.64);
    }
    const line1Y = detailed ? row.y + row.h * 0.46 : row.y + row.h / 2 + ts * 0.36;
    kit.drawTracked(g, shownIds[i]!, x0, line1Y, { size: idSize, family: bold, color: c.ink });
    arrow(g, ax, line1Y - ts * 0.34, aw, newest && fresh ? c.accent : c.inkFaint);
    kit.drawTracked(g, call.to, dx, line1Y, { size: toSize, family: bold, color: newest ? c.ink : c.inkDim });
    if (showTime) kit.drawTracked(g, times[i]!, right, line1Y, { ...timeFont, color: c.inkFaint, align: 'right' });
    if (detailed) {
      const parts = [detailOf(call, look), showTime ? '' : times[i], call.count >= 2 ? nthCall(call.count, ctx.locale) : ''].filter(Boolean).join(' · ');
      const font = { size: plan.detailSize, family: sans };
      kit.drawTracked(g, kit.truncate(g, parts, right - x0, font), x0, row.y + row.h * 0.82, { ...font, color: c.inkFaint });
    } else if (showTime && look.showService && call.service) {
      // The service after the destination, if there is room left: help, cut if it must be.
      const used = kit.measureTracked(g, call.to, { size: toSize, family: bold });
      const rest = right - timeW - (dx + used + ts * 0.6);
      const font = { size: Math.round(ts * 0.7), family: sans };
      if (rest > ts * 3) kit.drawTracked(g, kit.truncate(g, call.service, rest, font), dx + used + ts * 0.6, line1Y, { ...font, color: c.inkFaint });
    }
  });
}
