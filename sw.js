// 웹 대화 알림 받기. 서버 함수 push 가 { title: 보낸 사람, body, face: 보낸 사람 idle 스트립 주소, group } 을 보낸다.
// 아이폰은 받은 푸시마다 알림을 띄워야 한다(안 띄우면 구독을 끊는다). 못 읽어도 띄운다.
// 새 버전이 기다리지 않게 바로 넘긴다. 안 하면 홈 화면 앱을 완전히 닫기 전까지 옛 워커가 푸시를 받는다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const ICON = './assets/icon-192.png';
// 아이폰은 icon 을 무시하고 앱 아이콘을 쓴다(실기 확인). 얼굴을 받지 않고 바로 띄운다.
const APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

// 스트립 첫 칸(높이 = 프레임 한 변)을 4배 nearest 로 키운다.
async function faceIcon(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`face ${res.status}`);
  const img = await createImageBitmap(await res.blob());
  const n = img.height;
  const c = new OffscreenCanvas(n * 4, n * 4);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, n, n, 0, 0, n * 4, n * 4);
  const bytes = new Uint8Array(
    await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer(),
  );
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/png;base64,${btoa(bin)}`;
}

// 앱 아이콘 숫자: 웹 대화를 보기 전까지 받은 알림 수. 대화가 화면에 보이면 페이지(site/push.ts)가 지운다.
async function bump() {
  const c = await caches.open('hd-badge');
  const n = Number((await (await c.match('n'))?.text()) ?? 0) + 1;
  await c.put('n', new Response(String(n)));
  await self.navigator.setAppBadge?.(n);
}

self.addEventListener('push', (e) => {
  let title = '허기부기';
  let body = '';
  let face = '';
  let group = '';
  try {
    const d = e.data?.json();
    title = d?.title || title;
    body = d?.body ?? '';
    face = typeof d?.face === 'string' ? d.face : '';
    group = typeof d?.group === 'string' ? d.group : '';
  } catch {}
  e.waitUntil(
    (async () => {
      // 얼굴을 못 만들거나 늦어도 알림은 띄운다.
      const icon =
        face && !APPLE
          ? await Promise.race([
              faceIcon(face).catch(() => ICON),
              new Promise((r) => setTimeout(() => r(ICON), 3000)),
            ])
          : ICON;
      await self.registration.showNotification(title, {
        body,
        icon,
        badge: './assets/badge-96.png',
        // 그룹마다 한 장으로 바꿔 끼우고, 바뀔 때도 다시 울린다.
        tag: `hd-${group}`,
        renotify: true,
        data: { group },
      });
      await bump().catch(() => {});
      // 열린 페이지가 '내 아지트' 새 글 점을 다시 읽게.
      for (const c of await self.clients.matchAll({ type: 'window' }))
        c.postMessage({ type: 'push' });
    })(),
  );
});

// 구독 주소가 바뀌면 새로 받아 두고 표시만 남긴다. 워커엔 로그인 세션이 없어 저장은 다음에 페이지가 열릴 때 site/push.ts 가 한다.
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil(
    (async () => {
      const key = e.oldSubscription?.options?.applicationServerKey;
      if (!e.newSubscription && key)
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
      // 옛 주소: 페이지가 그 줄의 끈 알림 종류를 받아 새 구독에 잇는다.
      await (await caches.open('hd-push')).put(
        'changed',
        new Response(e.oldSubscription?.endpoint ?? '1'),
      );
    })(),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      // 방명록 새 글(group 'home')이면 대화를 연 뒤 내 아지트, 좋아요·답글(group 'home:<주인 id>')이면 그 방
      // (열린 탭은 메시지로, 새 탭은 #home·#home=<주인 id>).
      // 갤러리 댓글(group 'gallery:<종류>:<id>')이면 그 갤러리 상세(새 탭은 #gallery=<종류>:<id>).
      // 이용권 곧 끝남·새 효과(group 'pass')면 이용권 창(새 탭은 #passes). 친구 신청·수락(group 'friend')이면 친구 탭(#friends).
      // 그 밖은 대화 탭(#chat).
      const group = e.notification.data?.group ?? '';
      const home = /^home(?::([\w-]{1,64}))?$/.exec(group);
      const gallery = /^gallery:(character|made|item|emote):([\w-]+)$/.exec(
        group,
      );
      // 팔로우한 사람의 새 공개(group 'creator:<id>')면 그 사람 페이지(새 탭은 #creator=<id>).
      const creator = /^creator:([\w-]+)$/.exec(group);
      const pass = group === 'pass';
      const friend = group === 'friend';
      // 그룹·1:1 대화 말(group 이 방 id)이면 그 방(새 탭은 #room=<id>, 뒤로 가면 대화 목록).
      // 선물(group 'gift:<그룹 id>')도 그 그룹 방(머리줄 선물 칩이 있다).
      const room = /^(?:gift:)?([0-9a-f-]{36})$/i.exec(group)?.[1] ?? '';
      const url = new URL('./chat', self.location.href).href;
      const open = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      // 베타 판(/beta/chat) 탭도 같은 대화로 본다.
      const tab = open.find((c) =>
        new URL(c.url).pathname
          .replace(/^\/beta(?=\/)/, '')
          .startsWith(new URL(url).pathname),
      );
      if (!tab)
        return self.clients.openWindow(
          home
            ? `${url}#home${home[1] ? `=${home[1]}` : ''}`
            : gallery
              ? `${url}#gallery=${gallery[1]}:${gallery[2]}`
              : creator
                ? `${url}#creator=${creator[1]}`
                : pass
                  ? `${url}#passes`
                  : friend
                    ? `${url}#friends`
                    : room
                      ? `${url}#room=${room}`
                      : `${url}#chat`,
        );
      if (home) tab.postMessage({ type: 'home', owner: home[1] });
      if (gallery)
        tab.postMessage({ type: 'gallery', kind: gallery[1], id: gallery[2] });
      if (creator) tab.postMessage({ type: 'creator', id: creator[1] });
      if (pass) tab.postMessage({ type: 'passes' });
      if (friend) tab.postMessage({ type: 'friends' });
      // 대화 말이면 폰 아래 탭 줄을 대화 탭으로.
      if (!home && !gallery && !creator && !pass && !friend)
        tab.postMessage({ type: 'chat', ...(room && { room }) });
      return tab.focus();
    })(),
  );
});
