export type TextFile = { name: string; content: string; mime: 'text/plain' | 'application/json' };
export type TextExport = (file: TextFile) => Promise<void>;
