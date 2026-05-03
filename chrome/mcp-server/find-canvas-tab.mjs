import CDP from 'chrome-remote-interface';

const client = await CDP({ port: 9222 });
const { Target } = client;

const { targetInfos } = await Target.getTargets();

const windows = new Map();
for (const t of targetInfos.filter(x => x.type === 'page')) {
  const tClient = await CDP({ target: t.targetId, port: 9222 });
  const { Browser } = tClient;
  const { windowId } = await Browser.getWindowForTarget();
  if (!windows.has(windowId)) windows.set(windowId, []);
  windows.get(windowId).push({
    tabId: t.targetId,
    url: t.url,
    title: t.title
  });
  await tClient.close();
}

const windowIds = Array.from(windows.keys()).sort((a, b) => b - a);
const newestWindowId = windowIds[0];
const canvasTabs = windows.get(newestWindowId);

console.log(JSON.stringify({
  windowId: newestWindowId,
  tabs: canvasTabs
}, null, 2));

await client.close();
