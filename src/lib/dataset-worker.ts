import { REDUCERS } from './ourairports.ts';
self.onmessage = (e: MessageEvent) => {
  try { const { name, text } = e.data; postMessage({ rows: (REDUCERS as any)[name].fn(text) }); }
  catch (err: any) { postMessage({ error: err.message || String(err) }); }
};
