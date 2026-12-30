import { createHook } from 'workflow';

type Input = { n: number; size: number; token: string };

type Item = { id: number; name: string; price: number; tags: string[] };
type Doc = { revision: number; items: Item[] };

async function noop(i: number) {
  'use step';
  return i;
}

async function makeDoc(size: number): Promise<Doc> {
  'use step';
  const items = Array.from({ length: size }, (_, id) => ({
    id,
    name: `Item number ${id}`,
    price: id + 0.5,
    tags: ['alpha', 'beta', `tag-${id}`],
  }));
  return { revision: 0, items };
}

async function revise(doc: Doc): Promise<Doc> {
  'use step';
  return { ...doc, revision: doc.revision + 1 };
}

export async function sequential({ n }: Input) {
  'use workflow';
  let sum = 0;
  for (let i = 0; i < n; i++) sum += await noop(i);
  return sum;
}

export async function fanout({ n }: Input) {
  'use workflow';
  const results = await Promise.all(Array.from({ length: n }, (_, i) => noop(i)));
  return results.reduce((sum, value) => sum + value, 0);
}

export async function resume({ n, token }: Input) {
  'use workflow';
  const hook = createHook<number>({ token });
  let sum = 0;
  for (let i = 0; i < n; i++) sum += await noop(i);
  return sum + (await hook);
}

export async function payload({ n, size }: Input) {
  'use workflow';
  let doc = await makeDoc(size);
  for (let i = 0; i < n; i++) doc = await revise(doc);
  return doc.revision * 1_000_000 + doc.items.length;
}
