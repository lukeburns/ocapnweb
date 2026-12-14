// Compile-only checks of the published types: `npm run test:types`.
import { ref, sendOnly, type Ref } from 'ocap-proxy';
import { makePeer } from 'ocap-proxy/peer';
import { websocket } from 'ocap-proxy/websocket';

interface Reader { read(): string[] }
interface Notebook {
  write(text: string): void;
  read(): string[];
  reader(): Ref<Reader>;
  onPage(listener: (text: string) => void): void;
  info(): { title: string; reader: Ref<Reader> };
}

const pages: string[] = [];
const notebook = ref<Notebook>({
  write(text) { pages.push(text); },
  read: () => pages,
  reader: () => ref<Reader>({ read: () => pages }),
  onPage() {},
  info: () => ({ title: 't', reader: ref<Reader>({ read: () => pages }) }),
});

const main = async () => {
  const list: readonly string[] = await notebook.read();
  const piped: readonly string[] = await notebook.reader().read();
  const reader: Ref<Reader> = await notebook.reader();
  const title: string = await notebook.info().title;
  const viaField: readonly string[] = await notebook.info().reader.read();
  await notebook.write(Promise.resolve('later'));
  await notebook.onPage(text => text.toUpperCase());
  const nothing: void = sendOnly(notebook).write('x');
  const double = ref((x: number) => x * 2);
  const n: number = await double(2);
  await notebook.onPage(ref((text: string) => void text));

  // @ts-expect-error not a method of Notebook
  notebook.erase();
  // @ts-expect-error wrong argument type
  notebook.write(1);
  // @ts-expect-error a reader cannot write
  reader.write('x');
  // @ts-expect-error refs are not thenable
  notebook.then;

  const peer = await makePeer(websocket({ port: 0 }));
  const uri: string = await peer.publish(notebook);
  const remote = peer.ref<Notebook>(uri);
  const remotePages: readonly string[] = await remote.reader().read();
  const settled: Ref<Notebook> = await remote;
  const untyped = peer.ref(uri);
  await untyped.anything().goes.here();
  peer.close();
  return [list, piped, title, viaField, nothing, n, remotePages, settled];
};
void main;
