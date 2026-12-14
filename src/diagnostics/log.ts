import { summarize, compareRoleplay } from './metrics.ts';
import type { Metric } from './metrics.ts';

const MAX_ROWS = 100;
const MAX_BYTES = 60 * 1024;

export class DiagnosticsLog {
  private entries: { row: Metric; bytes: number }[] = [];
  private bytes = 0;

  record(row: Metric): void {
    const copy = { ...row };
    const bytes = new TextEncoder().encode(JSON.stringify(copy)).length;
    if (bytes > MAX_BYTES) return;
    this.entries.push({ row: copy, bytes });
    this.bytes += bytes;
    while (this.entries.length > MAX_ROWS || this.bytes > MAX_BYTES) {
      this.bytes -= this.entries.shift()?.bytes ?? 0;
    }
  }

  clear(): void {
    this.entries = [];
    this.bytes = 0;
  }

  snapshot() {
    const rows = this.entries.map(entry => ({ ...entry.row }));
    return { rows, comparisons: compareRoleplay(rows), summary: summarize(rows) };
  }

  export(format: 'txt' | 'json'): string {
    const report = {
      schema: 'talking-novel-v2-diagnostics', version: 1,
      tokenEstimate: 'ceil(UTF-8 bytes / 4), excluding role and template overhead',
      commonPrefix: 'Compared text and roles only. No KV cache hit data.',
      ...this.snapshot(),
    };
    if (format === 'json') return JSON.stringify(report);
    const line = (row: object) => Object.entries(row).map(([key, value]) => key + '=' + (value ?? '未取得')).join('  ');
    return ['Talking Novel V2 診断', '推定トークン数は本文UTF-8バイト数÷4の切り上げ。ロール書式の追加分は含まない。',
      '共通部分は送信文字列の比較。KVキャッシュ命中率は未取得。', line(report.summary), ...report.comparisons.map(line), ...report.rows.map(line)].join('\n');
  }
}
